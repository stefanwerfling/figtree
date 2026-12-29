import {randomUUID} from 'crypto';
import {hostname} from 'os';
import {RedisClient} from '../Db/RedisDb/RedisClient.js';
import {Logger} from '../Logger/Logger.js';
import {
    ClusterQueue,
    ClusterQueueConsumeOptions,
    ClusterQueueConsumer,
    ClusterQueueDeadLetter,
    ClusterQueueEnqueueOptions,
    ClusterQueueHandler,
    ClusterQueueMessage,
    ClusterQueueOptions,
    ClusterQueueStats
} from './ClusterQueue.js';

/**
 * Options for `RedisClusterQueue`.
 */
export type RedisClusterQueueOptions = ClusterQueueOptions & {
    /** Key namespace. Default `figtree`. */
    namespace?: string;
    /** Consumer group — every group receives every message once. Default `workers`. */
    group?: string;
};

/**
 * Stream entry as returned by node-redis.
 */
type StreamEntry = {id: string; message: Record<string, string>;};

/**
 * Message in flight in a consumer.
 */
type InFlight = {lane: number; entryId: string;};

/**
 * Lua: current Redis time in ms.
 */
const LUA_NOW = 'local t = redis.call("TIME") local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000) ';

/**
 * KEYS[1] delayed; ARGV[1] delayMs, ARGV[2] member.
 */
const LUA_DELAY = `${LUA_NOW}redis.call("ZADD", KEYS[1], now + tonumber(ARGV[1]), ARGV[2]) return now`;

/**
 * KEYS[1] delayed, KEYS[2] high lane, KEYS[3] normal lane; ARGV[1] limit. Moves due members into their lane.
 */
const LUA_PROMOTE = `${LUA_NOW}` +
    'local due = redis.call("ZRANGEBYSCORE", KEYS[1], "-inf", now, "LIMIT", 0, tonumber(ARGV[1])) ' +
    'for _, member in ipairs(due) do ' +
        'local key = KEYS[3] if string.sub(member, 1, 1) == "h" then key = KEYS[2] end ' +
        'redis.call("XADD", key, "*", "m", string.sub(member, 3)) ' +
        'redis.call("ZREM", KEYS[1], member) ' +
    'end ' +
    'return #due';

/**
 * KEYS[1] lane; ARGV[1] group, ARGV[2] entry id. Ack + delete.
 */
const LUA_ACK = 'if redis.call("XACK", KEYS[1], ARGV[1], ARGV[2]) == 0 then return 0 end ' +
    'redis.call("XDEL", KEYS[1], ARGV[2]) return 1';

/**
 * KEYS[1] lane, KEYS[2] delayed (retry) or dead stream; ARGV[1] group, ARGV[2] entry id, ARGV[3] retry|dead,
 * ARGV[4] delayMs (retry) or max dead letters, ARGV[5] member (retry) or dead letter json.
 * Does nothing when the entry was already acknowledged (another consumer took it over).
 */
const LUA_SETTLE = `${LUA_NOW}` +
    'if redis.call("XACK", KEYS[1], ARGV[1], ARGV[2]) == 0 then return 0 end ' +
    'redis.call("XDEL", KEYS[1], ARGV[2]) ' +
    'if ARGV[3] == "retry" then redis.call("ZADD", KEYS[2], now + tonumber(ARGV[4]), ARGV[5]) ' +
    'else redis.call("XADD", KEYS[2], "MAXLEN", "~", ARGV[4], "*", "m", ARGV[5]) end ' +
    'return 1';

/**
 * Sleep.
 * @param {number} ms
 */
const sleep = (ms: number): Promise<void> => new Promise((r) => {
    setTimeout(r, ms);
});

/**
 * `ClusterQueue` on Redis Streams — one consumer group, at-least-once delivery for all workers and hosts on the same
 * Redis (Redis >= 6.2).
 *
 * Keys (hash-tagged, so the Lua scripts also work on Redis Cluster), `<ns>:queue:{<name>}:`
 * - `h` / `n` — streams of the high / normal lane (acknowledged entries are deleted)
 * - `delayed` — sorted set of delayed messages and retries, score = due time on the Redis clock
 * - `dead` — stream of dead letters (capped at `maxDeadLetters`)
 *
 * A consumer reads with its own blocking connection (`RedisClient.duplicate()`), moves due delayed messages into the
 * lanes, renews its running messages every `visibilityMs / 3` and takes over messages of consumers that stopped
 * renewing for `visibilityMs` (crash). Such redeliveries count as attempts.
 */
export class RedisClusterQueue extends ClusterQueue {

    private readonly _client: RedisClient;
    private readonly _name: string;
    private readonly _group: string;
    private readonly _keys: {lanes: [string, string]; delayed: string; dead: string;};
    private _groupsReady: Promise<void> | null = null;

    /**
     * Constructor
     * @param {RedisClient} client connected client for regular commands
     * @param {string} name queue name
     * @param {RedisClusterQueueOptions} options
     */
    public constructor(client: RedisClient, name: string, options: RedisClusterQueueOptions = {}) {
        super(options);
        this._client = client;
        this._name = name;
        this._group = options.group ?? 'workers';

        const prefix = `${options.namespace ?? 'figtree'}:queue:{${name}}:`;

        this._keys = {lanes: [`${prefix}h`, `${prefix}n`], delayed: `${prefix}delayed`, dead: `${prefix}dead`};
    }

    /**
     * Queue name.
     * @return {string}
     */
    public getName(): string {
        return this._name;
    }

    public async enqueue<T = unknown>(payload: T, options: ClusterQueueEnqueueOptions = {}): Promise<string> {
        const message: ClusterQueueMessage<T> = {id: randomUUID(), payload: payload ?? (null as T), attempt: 1, enqueuedAt: Date.now()};
        const lane = (options.priority ?? 0) > 0 ? 0 : 1;
        const body = JSON.stringify(message);
        const delayMs = Math.max(0, Math.round(options.delayMs ?? 0));

        if (delayMs > 0) {
            await this._redis().eval(LUA_DELAY, {keys: [this._keys.delayed], arguments: [String(delayMs), `${lane === 0 ? 'h' : 'n'}|${body}`]});
        } else {
            await this._redis().xAdd(this._keys.lanes[lane], '*', {m: body});
        }

        return message.id;
    }

    public async consume<T = unknown>(handler: ClusterQueueHandler<T>, options: ClusterQueueConsumeOptions = {}): Promise<ClusterQueueConsumer> {
        await this._ensureGroups();

        const name = options.name ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
        const concurrency = Math.max(1, options.concurrency ?? 1);
        const blockMs = Math.max(10, options.blockMs ?? 500);
        const blocking = await this._client.duplicate();
        const inFlight = new Map<string, InFlight>();
        const settled = new Set<() => void>();
        const cursors: [string, string] = ['0-0', '0-0'];
        const state = {stopped: false};
        let lastReclaim = 0;

        const done = (): void => {
            for (const resolve of settled) {
                resolve();
            }

            settled.clear();
        };

        const start = (lane: number, entry: StreamEntry, deliveries: number): void => {
            const message = this._parse<T>(entry);

            if (message === null) {
                this._ack(lane, entry.id).catch(() => undefined);
                return;
            }

            const attempt = message.attempt + Math.max(0, deliveries - 1);

            if (attempt > this._options.maxAttempts) {
                this._settle(lane, entry.id, {...message, attempt: attempt - 1}, `consumer lost, delivered ${deliveries} times`, true).catch(() => undefined);
                return;
            }

            inFlight.set(message.id, {lane: lane, entryId: entry.id});

            handler({...message, attempt: attempt}).then(
                async() => this._ack(lane, entry.id),
                async(error: unknown) => this._settle(lane, entry.id, {...message, attempt: attempt}, this._errorText(error), attempt >= this._options.maxAttempts)
            ).catch((e: unknown) => {
                Logger.getLogger().error(`RedisClusterQueue(${this._name}): settle of ${message.id} failed, it will be redelivered`, e);
            }).finally(() => {
                inFlight.delete(message.id);
                done();
            });
        };

        const heartbeat = setInterval(() => {
            for (const lane of [0, 1]) {
                const ids = [...inFlight.values()].filter((f) => f.lane === lane).map((f) => f.entryId);

                if (ids.length > 0) {
                    this._redis().xClaimJustId(this._keys.lanes[lane], this._group, name, 0, ids).catch((e: unknown) => {
                        Logger.getLogger().warn(`RedisClusterQueue(${this._name}): renew failed: ${this._errorText(e)}`);
                    });
                }
            }
        }, Math.max(50, Math.floor(this._options.visibilityMs / 3)));

        heartbeat.unref();

        const loop = async(): Promise<void> => {
            while (!state.stopped) {
                const free = concurrency - inFlight.size;

                if (free <= 0) {
                    // eslint-disable-next-line no-await-in-loop -- wait for a free slot
                    await new Promise<void>((resolve) => {
                        settled.add(resolve);
                    });
                    continue;
                }

                try {
                    // eslint-disable-next-line no-await-in-loop -- one read cycle after the other
                    await this._redis().eval(LUA_PROMOTE, {keys: [this._keys.delayed, ...this._keys.lanes], arguments: ['100']});

                    if (Date.now() - lastReclaim >= this._options.visibilityMs / 2) {
                        lastReclaim = Date.now();
                        // eslint-disable-next-line no-await-in-loop -- see above
                        await this._reclaim(name, free, cursors, start);
                        continue;
                    }

                    // eslint-disable-next-line no-await-in-loop -- see above
                    const reply = await blocking.getClient().xReadGroup(this._group, name, [
                        {key: this._keys.lanes[0], id: '>'},
                        {key: this._keys.lanes[1], id: '>'}
                    ], {COUNT: free, BLOCK: blockMs}) as {name: string; messages: StreamEntry[];}[] | null;

                    for (const stream of [...reply ?? []].sort((a, b) => (a.name === this._keys.lanes[0] ? -1 : 0) - (b.name === this._keys.lanes[0] ? -1 : 0))) {
                        for (const entry of stream.messages) {
                            start(stream.name === this._keys.lanes[0] ? 0 : 1, entry, 1);
                        }
                    }
                } catch (e) {
                    if (state.stopped) {
                        break;
                    }

                    if (this._errorText(e).includes('NOGROUP')) {
                        this._groupsReady = null;
                        // eslint-disable-next-line no-await-in-loop -- recreate after purge()
                        await this._ensureGroups().catch(() => undefined);
                        continue;
                    }

                    Logger.getLogger().error(`RedisClusterQueue(${this._name}): read failed`, e);
                    // eslint-disable-next-line no-await-in-loop -- back off after an error
                    await sleep(1000);
                }
            }
        };

        const running = loop();

        return {
            stop: async(): Promise<void> => {
                state.stopped = true;
                done();
                await running;

                while (inFlight.size > 0) {
                    // eslint-disable-next-line no-await-in-loop -- wait for the running handlers
                    await new Promise<void>((resolve) => {
                        settled.add(resolve);
                    });
                }

                clearInterval(heartbeat);
                await this._removeConsumer(name);
                await blocking.disconnect().catch(() => undefined);
            }
        };
    }

    public async stats(): Promise<ClusterQueueStats> {
        await this._ensureGroups();

        const redis = this._redis();
        const [lenH, lenN, pendH, pendN, delayed, dead] = await Promise.all([
            redis.xLen(this._keys.lanes[0]),
            redis.xLen(this._keys.lanes[1]),
            redis.xPending(this._keys.lanes[0], this._group),
            redis.xPending(this._keys.lanes[1], this._group),
            redis.zCard(this._keys.delayed),
            redis.xLen(this._keys.dead)
        ]);
        const pending = Number(pendH.pending) + Number(pendN.pending);

        return {ready: Number(lenH) + Number(lenN) - pending, delayed: Number(delayed), pending: pending, dead: Number(dead)};
    }

    public async deadLetters<T = unknown>(limit: number = 100): Promise<ClusterQueueDeadLetter<T>[]> {
        const entries = await this._redis().xRange(this._keys.dead, '-', '+', {COUNT: limit}) as StreamEntry[];

        return entries.map((e) => JSON.parse(e.message.m) as ClusterQueueDeadLetter<T>);
    }

    public async requeueDead(ids?: string[]): Promise<number> {
        const redis = this._redis();
        const entries = await redis.xRange(this._keys.dead, '-', '+') as StreamEntry[];
        let count = 0;

        for (const entry of entries) {
            const dead = JSON.parse(entry.message.m) as ClusterQueueDeadLetter;

            if (ids === undefined || ids.includes(dead.id)) {
                const message: ClusterQueueMessage = {id: dead.id, payload: dead.payload, attempt: 1, enqueuedAt: dead.enqueuedAt};

                // eslint-disable-next-line no-await-in-loop -- keep the order of the dead letters
                await redis.multi().xAdd(this._keys.lanes[1], '*', {m: JSON.stringify(message)}).xDel(this._keys.dead, entry.id).exec();
                count++;
            }
        }

        return count;
    }

    public async purge(): Promise<void> {
        await this._redis().unlink([...this._keys.lanes, this._keys.delayed, this._keys.dead]);
        this._groupsReady = null;
    }

    /**
     * Raw node-redis client.
     * @return {ReturnType<RedisClient['getClient']>}
     * @private
     */
    private _redis(): ReturnType<RedisClient['getClient']> {
        return this._client.getClient();
    }

    /**
     * Create the consumer group on both lanes (from the beginning, so messages enqueued before the first consumer
     * are delivered).
     * @private
     */
    private async _ensureGroups(): Promise<void> {
        this._groupsReady ??= Promise.all(this._keys.lanes.map(async(key) => {
            try {
                await this._redis().xGroupCreate(key, this._group, '0', {MKSTREAM: true});
            } catch (e) {
                if (!this._errorText(e).includes('BUSYGROUP')) {
                    throw e;
                }
            }
        })).then(() => undefined, (e: unknown) => {
            this._groupsReady = null;
            throw e;
        });

        return this._groupsReady;
    }

    /**
     * Take over messages of consumers that stopped renewing them.
     * @param {string} consumer
     * @param {number} free
     * @param {[string, string]} cursors XAUTOCLAIM cursor per lane
     * @param {Function} start
     * @private
     */
    private async _reclaim(consumer: string, free: number, cursors: [string, string], start: (lane: number, entry: StreamEntry, deliveries: number) => void): Promise<void> {
        let left = free;

        for (const lane of [0, 1]) {
            if (left <= 0) {
                return;
            }

            const key = this._keys.lanes[lane];
            // eslint-disable-next-line no-await-in-loop -- lanes in priority order, bounded by the free slots
            const reply = await this._redis().xAutoClaim(key, this._group, consumer, this._options.visibilityMs, cursors[lane], {COUNT: left});

            // eslint-disable-next-line require-atomic-updates -- the cursors belong to this one consumer loop
            cursors[lane] = String(reply.nextId);

            for (const entry of reply.messages) {
                if (entry === null) {
                    continue;
                }

                // eslint-disable-next-line no-await-in-loop -- rare path (crashed consumers)
                const [info] = await this._redis().xPendingRange(key, this._group, entry.id, entry.id, 1);

                start(lane, entry as unknown as StreamEntry, Number(info?.deliveriesCounter ?? 2));
                left--;
            }
        }
    }

    /**
     * Acknowledge and delete an entry.
     * @param {number} lane
     * @param {string} entryId
     * @private
     */
    private async _ack(lane: number, entryId: string): Promise<void> {
        await this._redis().eval(LUA_ACK, {keys: [this._keys.lanes[lane]], arguments: [this._group, entryId]});
    }

    /**
     * Failed message: schedule a retry or move it to the dead letters.
     * @param {number} lane
     * @param {string} entryId
     * @param {ClusterQueueMessage} message
     * @param {string} error
     * @param {boolean} dead
     * @private
     */
    private async _settle(lane: number, entryId: string, message: ClusterQueueMessage<any>, error: string, dead: boolean): Promise<void> {
        if (dead) {
            const letter: ClusterQueueDeadLetter = {...message, error: error, failedAt: Date.now()};

            Logger.getLogger().warn(`RedisClusterQueue(${this._name}): message ${message.id} moved to the dead letters after ${message.attempt} attempts: ${error}`);
            await this._redis().eval(LUA_SETTLE, {
                keys: [this._keys.lanes[lane], this._keys.dead],
                arguments: [this._group, entryId, 'dead', String(this._options.maxDeadLetters), JSON.stringify(letter)]
            });
            return;
        }

        const retry: ClusterQueueMessage = {...message, attempt: message.attempt + 1};

        await this._redis().eval(LUA_SETTLE, {
            keys: [this._keys.lanes[lane], this._keys.delayed],
            arguments: [this._group, entryId, 'retry', String(this._retryDelay(message.attempt)), `n|${JSON.stringify(retry)}`]
        });
    }

    /**
     * Remove a stopped consumer from the group (only without pending messages — they would be lost otherwise).
     * @param {string} consumer
     * @private
     */
    private async _removeConsumer(consumer: string): Promise<void> {
        await Promise.all(this._keys.lanes.map(async(key) => {
            try {
                const pending = await this._redis().xPendingRange(key, this._group, '-', '+', 1, {consumer: consumer});

                if (pending.length === 0) {
                    await this._redis().xGroupDelConsumer(key, this._group, consumer);
                }
            } catch {
                // consumer cleanup is best effort
            }
        }));
    }

    /**
     * Parse a stream entry.
     * @param {StreamEntry} entry
     * @return {ClusterQueueMessage<T>|null}
     * @template T
     * @private
     */
    private _parse<T>(entry: StreamEntry): ClusterQueueMessage<T> | null {
        try {
            return JSON.parse(entry.message.m) as ClusterQueueMessage<T>;
        } catch {
            Logger.getLogger().error(`RedisClusterQueue(${this._name}): dropped unreadable entry ${entry.id}`);
            return null;
        }
    }

}