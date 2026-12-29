import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { Logger } from '../Logger/Logger.js';
import { ClusterQueue } from './ClusterQueue.js';
const LUA_NOW = 'local t = redis.call("TIME") local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000) ';
const LUA_DELAY = `${LUA_NOW}redis.call("ZADD", KEYS[1], now + tonumber(ARGV[1]), ARGV[2]) return now`;
const LUA_PROMOTE = `${LUA_NOW}` +
    'local due = redis.call("ZRANGEBYSCORE", KEYS[1], "-inf", now, "LIMIT", 0, tonumber(ARGV[1])) ' +
    'for _, member in ipairs(due) do ' +
    'local key = KEYS[3] if string.sub(member, 1, 1) == "h" then key = KEYS[2] end ' +
    'redis.call("XADD", key, "*", "m", string.sub(member, 3)) ' +
    'redis.call("ZREM", KEYS[1], member) ' +
    'end ' +
    'return #due';
const LUA_ACK = 'if redis.call("XACK", KEYS[1], ARGV[1], ARGV[2]) == 0 then return 0 end ' +
    'redis.call("XDEL", KEYS[1], ARGV[2]) return 1';
const LUA_SETTLE = `${LUA_NOW}` +
    'if redis.call("XACK", KEYS[1], ARGV[1], ARGV[2]) == 0 then return 0 end ' +
    'redis.call("XDEL", KEYS[1], ARGV[2]) ' +
    'if ARGV[3] == "retry" then redis.call("ZADD", KEYS[2], now + tonumber(ARGV[4]), ARGV[5]) ' +
    'else redis.call("XADD", KEYS[2], "MAXLEN", "~", ARGV[4], "*", "m", ARGV[5]) end ' +
    'return 1';
const sleep = (ms) => new Promise((r) => {
    setTimeout(r, ms);
});
export class RedisClusterQueue extends ClusterQueue {
    _client;
    _name;
    _group;
    _keys;
    _groupsReady = null;
    constructor(client, name, options = {}) {
        super(options);
        this._client = client;
        this._name = name;
        this._group = options.group ?? 'workers';
        const prefix = `${options.namespace ?? 'figtree'}:queue:{${name}}:`;
        this._keys = { lanes: [`${prefix}h`, `${prefix}n`], delayed: `${prefix}delayed`, dead: `${prefix}dead` };
    }
    getName() {
        return this._name;
    }
    async enqueue(payload, options = {}) {
        const message = { id: randomUUID(), payload: payload ?? null, attempt: 1, enqueuedAt: Date.now() };
        const lane = (options.priority ?? 0) > 0 ? 0 : 1;
        const body = JSON.stringify(message);
        const delayMs = Math.max(0, Math.round(options.delayMs ?? 0));
        if (delayMs > 0) {
            await this._redis().eval(LUA_DELAY, { keys: [this._keys.delayed], arguments: [String(delayMs), `${lane === 0 ? 'h' : 'n'}|${body}`] });
        }
        else {
            await this._redis().xAdd(this._keys.lanes[lane], '*', { m: body });
        }
        return message.id;
    }
    async consume(handler, options = {}) {
        await this._ensureGroups();
        const name = options.name ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
        const concurrency = Math.max(1, options.concurrency ?? 1);
        const blockMs = Math.max(10, options.blockMs ?? 500);
        const blocking = await this._client.duplicate();
        const inFlight = new Map();
        const settled = new Set();
        const cursors = ['0-0', '0-0'];
        const state = { stopped: false };
        let lastReclaim = 0;
        const done = () => {
            for (const resolve of settled) {
                resolve();
            }
            settled.clear();
        };
        const start = (lane, entry, deliveries) => {
            const message = this._parse(entry);
            if (message === null) {
                this._ack(lane, entry.id).catch(() => undefined);
                return;
            }
            const attempt = message.attempt + Math.max(0, deliveries - 1);
            if (attempt > this._options.maxAttempts) {
                this._settle(lane, entry.id, { ...message, attempt: attempt - 1 }, `consumer lost, delivered ${deliveries} times`, true).catch(() => undefined);
                return;
            }
            inFlight.set(message.id, { lane: lane, entryId: entry.id });
            handler({ ...message, attempt: attempt }).then(async () => this._ack(lane, entry.id), async (error) => this._settle(lane, entry.id, { ...message, attempt: attempt }, this._errorText(error), attempt >= this._options.maxAttempts)).catch((e) => {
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
                    this._redis().xClaimJustId(this._keys.lanes[lane], this._group, name, 0, ids).catch((e) => {
                        Logger.getLogger().warn(`RedisClusterQueue(${this._name}): renew failed: ${this._errorText(e)}`);
                    });
                }
            }
        }, Math.max(50, Math.floor(this._options.visibilityMs / 3)));
        heartbeat.unref();
        const loop = async () => {
            while (!state.stopped) {
                const free = concurrency - inFlight.size;
                if (free <= 0) {
                    await new Promise((resolve) => {
                        settled.add(resolve);
                    });
                    continue;
                }
                try {
                    await this._redis().eval(LUA_PROMOTE, { keys: [this._keys.delayed, ...this._keys.lanes], arguments: ['100'] });
                    if (Date.now() - lastReclaim >= this._options.visibilityMs / 2) {
                        lastReclaim = Date.now();
                        await this._reclaim(name, free, cursors, start);
                        continue;
                    }
                    const reply = await blocking.getClient().xReadGroup(this._group, name, [
                        { key: this._keys.lanes[0], id: '>' },
                        { key: this._keys.lanes[1], id: '>' }
                    ], { COUNT: free, BLOCK: blockMs });
                    for (const stream of [...reply ?? []].sort((a, b) => (a.name === this._keys.lanes[0] ? -1 : 0) - (b.name === this._keys.lanes[0] ? -1 : 0))) {
                        for (const entry of stream.messages) {
                            start(stream.name === this._keys.lanes[0] ? 0 : 1, entry, 1);
                        }
                    }
                }
                catch (e) {
                    if (state.stopped) {
                        break;
                    }
                    if (this._errorText(e).includes('NOGROUP')) {
                        this._groupsReady = null;
                        await this._ensureGroups().catch(() => undefined);
                        continue;
                    }
                    Logger.getLogger().error(`RedisClusterQueue(${this._name}): read failed`, e);
                    await sleep(1000);
                }
            }
        };
        const running = loop();
        return {
            stop: async () => {
                state.stopped = true;
                done();
                await running;
                while (inFlight.size > 0) {
                    await new Promise((resolve) => {
                        settled.add(resolve);
                    });
                }
                clearInterval(heartbeat);
                await this._removeConsumer(name);
                await blocking.disconnect().catch(() => undefined);
            }
        };
    }
    async stats() {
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
        return { ready: Number(lenH) + Number(lenN) - pending, delayed: Number(delayed), pending: pending, dead: Number(dead) };
    }
    async deadLetters(limit = 100) {
        const entries = await this._redis().xRange(this._keys.dead, '-', '+', { COUNT: limit });
        return entries.map((e) => JSON.parse(e.message.m));
    }
    async requeueDead(ids) {
        const redis = this._redis();
        const entries = await redis.xRange(this._keys.dead, '-', '+');
        let count = 0;
        for (const entry of entries) {
            const dead = JSON.parse(entry.message.m);
            if (ids === undefined || ids.includes(dead.id)) {
                const message = { id: dead.id, payload: dead.payload, attempt: 1, enqueuedAt: dead.enqueuedAt };
                await redis.multi().xAdd(this._keys.lanes[1], '*', { m: JSON.stringify(message) }).xDel(this._keys.dead, entry.id).exec();
                count++;
            }
        }
        return count;
    }
    async purge() {
        await this._redis().unlink([...this._keys.lanes, this._keys.delayed, this._keys.dead]);
        this._groupsReady = null;
    }
    _redis() {
        return this._client.getClient();
    }
    async _ensureGroups() {
        this._groupsReady ??= Promise.all(this._keys.lanes.map(async (key) => {
            try {
                await this._redis().xGroupCreate(key, this._group, '0', { MKSTREAM: true });
            }
            catch (e) {
                if (!this._errorText(e).includes('BUSYGROUP')) {
                    throw e;
                }
            }
        })).then(() => undefined, (e) => {
            this._groupsReady = null;
            throw e;
        });
        return this._groupsReady;
    }
    async _reclaim(consumer, free, cursors, start) {
        let left = free;
        for (const lane of [0, 1]) {
            if (left <= 0) {
                return;
            }
            const key = this._keys.lanes[lane];
            const reply = await this._redis().xAutoClaim(key, this._group, consumer, this._options.visibilityMs, cursors[lane], { COUNT: left });
            cursors[lane] = String(reply.nextId);
            for (const entry of reply.messages) {
                if (entry === null) {
                    continue;
                }
                const [info] = await this._redis().xPendingRange(key, this._group, entry.id, entry.id, 1);
                start(lane, entry, Number(info?.deliveriesCounter ?? 2));
                left--;
            }
        }
    }
    async _ack(lane, entryId) {
        await this._redis().eval(LUA_ACK, { keys: [this._keys.lanes[lane]], arguments: [this._group, entryId] });
    }
    async _settle(lane, entryId, message, error, dead) {
        if (dead) {
            const letter = { ...message, error: error, failedAt: Date.now() };
            Logger.getLogger().warn(`RedisClusterQueue(${this._name}): message ${message.id} moved to the dead letters after ${message.attempt} attempts: ${error}`);
            await this._redis().eval(LUA_SETTLE, {
                keys: [this._keys.lanes[lane], this._keys.dead],
                arguments: [this._group, entryId, 'dead', String(this._options.maxDeadLetters), JSON.stringify(letter)]
            });
            return;
        }
        const retry = { ...message, attempt: message.attempt + 1 };
        await this._redis().eval(LUA_SETTLE, {
            keys: [this._keys.lanes[lane], this._keys.delayed],
            arguments: [this._group, entryId, 'retry', String(this._retryDelay(message.attempt)), `n|${JSON.stringify(retry)}`]
        });
    }
    async _removeConsumer(consumer) {
        await Promise.all(this._keys.lanes.map(async (key) => {
            try {
                const pending = await this._redis().xPendingRange(key, this._group, '-', '+', 1, { consumer: consumer });
                if (pending.length === 0) {
                    await this._redis().xGroupDelConsumer(key, this._group, consumer);
                }
            }
            catch {
            }
        }));
    }
    _parse(entry) {
        try {
            return JSON.parse(entry.message.m);
        }
        catch {
            Logger.getLogger().error(`RedisClusterQueue(${this._name}): dropped unreadable entry ${entry.id}`);
            return null;
        }
    }
}
//# sourceMappingURL=RedisClusterQueue.js.map