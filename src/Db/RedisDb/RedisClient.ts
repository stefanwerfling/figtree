import {createClient, RedisClientType} from 'redis';
import {Logger} from '../../Logger/Logger.js';
import {RedisChannel} from './RedisChannel.js';

/**
 * Redis client options
 */
export type RedisClientOptions = {
    url: string;
    password?: string;
};

/**
 * Function channel callback
 */
export type FunChannelCallback = (message: string) => Promise<void>;

/**
 * Redis client object
 */
export class RedisClient {

    /**
     * Instance from RedisClient
     * @protected
     */
    protected static _instance: RedisClient|null = null;

    /**
     * Return an instance from RedisClient
     * @param {RedisClientOptions} options
     * @returns {RedisClient}
     */
    public static getInstance(options?: RedisClientOptions): RedisClient {
        if (RedisClient._instance === null) {
            if (options) {
                RedisClient._instance = new RedisClient(options);
            } else {
                throw new Error('RedisClient::getInstance: Option not set for Redis client init!');
            }
        }

        return RedisClient._instance;
    }

    /**
     * Return has an instance
     */
    public static hasInstance(): boolean {
        return RedisClient._instance !== null;
    }

    /**
     * Client object
     * @protected
     */
    protected _client: RedisClientType;

    /**
     * Return the underlying node-redis client. Useful for libraries that expect
     * a raw client instance (e.g. connect-redis's session store).
     * @return {RedisClientType}
     */
    public getClient(): RedisClientType {
        return this._client;
    }

    /**
     * Stored options — used by duplicate().
     * @protected
     */
    protected _options: RedisClientOptions;

    /**
     * Is Connected
     * @protected
     */
    protected _isConnect: boolean = false;

    /**
     * Constructor
     * @param {RedisClientOptions} options
     */
    public constructor(options: RedisClientOptions) {
        this._options = options;

        if (options.password) {
            this._client = createClient({
                url: options.url,
                password: options.password
            });
        } else {
            this._client = createClient({
                url: options.url,
            });
        }

        this._client.on('error', (err) => {
            Logger.getLogger().error('RedisClient::client::error: Redis Client Error', err);
        });
    }

    /**
     * Create a connected sibling client that shares the same options.
     * Required for Pub/Sub: a connection that has called `subscribe` cannot
     * issue regular commands, so a separate connection is needed.
     * @return {RedisClient}
     */
    public async duplicate(): Promise<RedisClient> {
        const sibling = new RedisClient(this._options);
        await sibling.connect();

        return sibling;
    }

    /**
     * Subscribe to a Redis channel. The callback receives the raw message string.
     * @param {string} channel
     * @param {FunChannelCallback} callback
     */
    public async subscribe(channel: string, callback: FunChannelCallback): Promise<void> {
        if (!this._isConnect) {
            throw new Error('RedisClient::subscribe: client is not connected');
        }

        await this._client.subscribe(channel, async(message) => {
            await callback(message);
        });
    }

    /**
     * Unsubscribe from a Redis channel.
     * @param {string} channel
     */
    public async unsubscribe(channel: string): Promise<void> {
        if (!this._isConnect) {
            return;
        }

        await this._client.unsubscribe(channel);
    }

    /**
     * Connect to server. Idempotent — safe to call from multiple call sites
     * (e.g. RedisDBService.start() AND RedisSharedStore.init()).
     */
    public async connect(): Promise<void> {
        if (this._client.isOpen) {
            this._isConnect = true;
            return;
        }

        await this._client.connect();
        this._isConnect = true;
    }

    /**
     * Disconnect from server
     */
    public async disconnect(): Promise<void> {
        if (!this._isConnect) {
            return;
        }

        // destroy() is the v5 name of the v4 disconnect(): closes at once, without QUIT
        this._client.destroy();
        this._isConnect = false;
    }

    /**
     * register a channel
     * @param {string} channel
     * @param {FunChannelCallback} callback
     */
    protected async _registerChannel(channel: string, callback: FunChannelCallback): Promise<void> {
        if (!this._isConnect) {
            return;
        }

        await this._client.subscribe(channel, async(message) => {
            await callback(message);
        });
    }

    /**
     * Register channels
     * @param {RedisChannel<any>[]} channels
     */
    public async registerChannels(channels: RedisChannel<any>[]): Promise<void> {
        for await (const channel of channels) {
            await this._registerChannel(
                channel.getName(),
                async(message: string): Promise<void> => {
                    try {
                        const data = JSON.parse(message);
                        await channel.listen(data);
                    } catch (e) {
                        Logger.getLogger().error('RedisClient::registerChannels: Redis client channel resive data parse error!', e);
                    }
                }
            );
        }
    }

    /**
     * sendChannel
     * @param {string} channel
     * @param {string} data
     */
    public async sendChannel(channel: string, data: string): Promise<void> {
        await this._client.publish(channel, data);
    }

    /**
     * Return is connected
     * @return {boolean}
     */
    public isConnected(): boolean {
        try {
            return this._client.isOpen && this._client.isReady;
        } catch {
            return false;
        }
    }

    /**
     * Build the key for namespace
     * @param {string} key
     * @param {string} namespace
     * @return {string}
     * @protected
     */
    protected _buildKey(key: string, namespace?: string): string {
        if (!namespace) {
            return key;
        }

        const normalizedNs = namespace.endsWith(':') ? namespace : `${namespace  }:`;
        return `${normalizedNs}${key}`;
    }

    /**
     * Get value by key (and namespace)
     * @param {string} key
     * @param {string} namespace
     * @return {T|null}
     * @template T = any
     */
    public async get<T = any>(key: string, namespace?: string): Promise<T|null> {
        const rkey = this._buildKey(key, namespace);
        const raw = await this._client.get(rkey);

        if (!raw) {
            return null;
        }

        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    /**
     * Set the value by key.
     * @param {string} key
     * @param {T} value
     * @param {string} namespace
     * @param {number} ttlMs Optional TTL in milliseconds — uses Redis `PX` option.
     * @template T = any
     */
    public async set<T = any>(key: string, value: T, namespace?: string, ttlMs?: number): Promise<void> {
        const rkey = this._buildKey(key, namespace);

        if (ttlMs && ttlMs > 0) {
            await this._client.set(rkey, JSON.stringify(value), { PX: ttlMs });
        } else {
            await this._client.set(rkey, JSON.stringify(value));
        }
    }

    /**
     * Atomic "set if key is absent (or expired)". Backed by Redis `SET NX PX`.
     * Returns true when the key was created.
     * @param {string} key
     * @param {T} value
     * @param {string} namespace
     * @param {number} ttlMs
     * @return {boolean}
     * @template T = any
     */
    public async setIfAbsent<T = any>(
        key: string,
        value: T,
        namespace?: string,
        ttlMs?: number
    ): Promise<boolean> {
        const rkey = this._buildKey(key, namespace);
        const opts: { NX: true; PX?: number; } = { NX: true };

        if (ttlMs && ttlMs > 0) {
            opts.PX = ttlMs;
        }

        const result = await this._client.set(rkey, JSON.stringify(value), opts);
        return result === 'OK';
    }

    /**
     * Atomic compare-and-set. Updates the value (and refreshes TTL) only if
     * the current value equals `expected`. Returns true on update.
     *
     * Implemented via a tiny server-side Lua script — single roundtrip, atomic
     * by Redis itself.
     *
     * @param {string} key
     * @param {T} expected
     * @param {T} next
     * @param {string} namespace
     * @param {number} ttlMs
     * @return {boolean}
     * @template T = any
     */
    public async compareAndSet<T = any>(
        key: string,
        expected: T,
        next: T,
        namespace?: string,
        ttlMs?: number
    ): Promise<boolean> {
        const rkey = this._buildKey(key, namespace);

        // Lua: if GET == expected then SET (with PX if given) and return 1, else 0.
        const script =
            'if redis.call("get", KEYS[1]) == ARGV[1] then ' +
                'if tonumber(ARGV[3]) > 0 then ' +
                    'redis.call("set", KEYS[1], ARGV[2], "PX", tonumber(ARGV[3])) ' +
                'else ' +
                    'redis.call("set", KEYS[1], ARGV[2]) ' +
                'end; return 1 ' +
            'else return 0 end';

        const result = await this._client.eval(script, {
            keys: [rkey],
            arguments: [
                JSON.stringify(expected),
                JSON.stringify(next),
                String(ttlMs ?? 0)
            ]
        });

        return result === 1;
    }

    /**
     * Atomic compare-and-delete. Deletes the key only if its current value
     * equals `expected`. Returns true on delete.
     *
     * @param {string} key
     * @param {T} expected
     * @param {string} namespace
     * @return {boolean}
     * @template T = any
     */
    public async deleteIfEqual<T = any>(
        key: string,
        expected: T,
        namespace?: string
    ): Promise<boolean> {
        const rkey = this._buildKey(key, namespace);

        const script =
            'if redis.call("get", KEYS[1]) == ARGV[1] then ' +
                'return redis.call("del", KEYS[1]) ' +
            'else return 0 end';

        const result = await this._client.eval(script, {
            keys: [rkey],
            arguments: [JSON.stringify(expected)]
        });

        return result === 1;
    }

    /**
     * Atomic fixed-window increment. `INCR`s the key and sets `PEXPIRE windowMs`
     * when the key was just created (or has no TTL). Returns the new count and
     * the remaining TTL in milliseconds.
     *
     * @param {string} key
     * @param {number} windowMs
     * @param {string} namespace
     * @return {{count: number, ttlMs: number}}
     */
    public async increment(
        key: string,
        windowMs: number,
        namespace?: string
    ): Promise<{count: number; ttlMs: number;}> {
        const rkey = this._buildKey(key, namespace);

        const script =
            'local c = redis.call("incr", KEYS[1]) ' +
            'local t = redis.call("pttl", KEYS[1]) ' +
            'if c == 1 or t < 0 then ' +
                'redis.call("pexpire", KEYS[1], tonumber(ARGV[1])) ' +
                't = tonumber(ARGV[1]) ' +
            'end ' +
            'return {c, t}';

        const result = await this._client.eval(script, {
            keys: [rkey],
            arguments: [String(windowMs)]
        }) as [number, number];

        return {
            count: Number(result[0]),
            ttlMs: Number(result[1])
        };
    }

    /**
     * Atomic decrement of a counter created by `increment()`. Never goes below
     * 0, keeps the TTL, no-op for a missing key.
     * @param {string} key
     * @param {string} namespace
     */
    public async decrement(key: string, namespace?: string): Promise<void> {
        const rkey = this._buildKey(key, namespace);

        const script =
            'local v = tonumber(redis.call("get", KEYS[1]) or "0") ' +
            'if v and v > 0 then redis.call("decr", KEYS[1]) end ' +
            'return 0';

        await this._client.eval(script, {
            keys: [rkey],
            arguments: []
        });
    }

    /**
     * Current Redis server time (`TIME`) in epoch milliseconds.
     * @return {number}
     */
    public async time(): Promise<number> {
        // node-redis >= 5: [unix seconds, microseconds] as strings
        const [seconds, microseconds] = await this._client.time();

        return (Number(seconds) * 1000) + Math.floor(Number(microseconds) / 1000);
    }

    /**
     * Scan keys matching a glob pattern and return them.
     * @param {string} pattern
     * @return {string[]}
     */
    public async scanKeys(pattern: string): Promise<string[]> {
        if (!this.isConnected()) {
            return [];
        }

        const keys: string[] = [];

        // node-redis >= 5 yields batches of keys (a batch may be empty)
        for await (const batch of this._client.scanIterator({ MATCH: pattern })) {
            keys.push(...batch);
        }

        return keys;
    }

    /**
     * Delete the value by key
     * @param {string} key
     * @param {string} namespace
     */
    public async delete(key: string, namespace?: string): Promise<void> {
        const rkey = this._buildKey(key, namespace);
        await this._client.del(rkey);
    }

    /**
     * Unlink a delete witout blocking
     * @param {string} key
     * @param {string} namespace
     */
    public async unlink(key: string, namespace?: string): Promise<void> {
        const rkey = this._buildKey(key, namespace);
        await this._client.unlink(rkey);
    }

    /**
     * has a value by key
     * @param {string} key
     * @param {string} namespace
     * @return {boolean}
     */
    public async has(key: string, namespace?: string): Promise<boolean> {
        const rkey = this._buildKey(key, namespace);
        const exists = await this._client.exists(rkey);

        return exists === 1;
    }

    /**
     * clear all
     */
    public async clearAll(): Promise<void> {
        await this._client.flushDb();
    }

    /**
     * clear all by namespace
     * @param {string} namespace
     */
    public async clearNamespace(namespace: string): Promise<void> {
        if (!this.isConnected()) {
            return;
        }

        const keys: string[] = [];

        // node-redis >= 5 yields batches of keys (a batch may be empty)
        for await (const batch of this._client.scanIterator({ MATCH: `${namespace}:*` })) {
            keys.push(...batch);
        }

        if (keys.length > 0) {
            await this._client.unlink(keys);
        }
    }

}