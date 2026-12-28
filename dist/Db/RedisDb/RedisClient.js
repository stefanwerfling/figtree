import { createClient } from 'redis';
import { Logger } from '../../Logger/Logger.js';
export class RedisClient {
    static _instance = null;
    static getInstance(options) {
        if (RedisClient._instance === null) {
            if (options) {
                RedisClient._instance = new RedisClient(options);
            }
            else {
                throw new Error('RedisClient::getInstance: Option not set for Redis client init!');
            }
        }
        return RedisClient._instance;
    }
    static hasInstance() {
        return RedisClient._instance !== null;
    }
    _client;
    getClient() {
        return this._client;
    }
    _options;
    _isConnect = false;
    constructor(options) {
        this._options = options;
        if (options.password) {
            this._client = createClient({
                url: options.url,
                password: options.password
            });
        }
        else {
            this._client = createClient({
                url: options.url,
            });
        }
        this._client.on('error', (err) => {
            Logger.getLogger().error('RedisClient::client::error: Redis Client Error', err);
        });
    }
    async duplicate() {
        const sibling = new RedisClient(this._options);
        await sibling.connect();
        return sibling;
    }
    async subscribe(channel, callback) {
        if (!this._isConnect) {
            throw new Error('RedisClient::subscribe: client is not connected');
        }
        await this._client.subscribe(channel, async (message) => {
            await callback(message);
        });
    }
    async unsubscribe(channel) {
        if (!this._isConnect) {
            return;
        }
        await this._client.unsubscribe(channel);
    }
    async connect() {
        if (this._client.isOpen) {
            this._isConnect = true;
            return;
        }
        await this._client.connect();
        this._isConnect = true;
    }
    async disconnect() {
        if (!this._isConnect) {
            return;
        }
        this._client.destroy();
        this._isConnect = false;
    }
    async _registerChannel(channel, callback) {
        if (!this._isConnect) {
            return;
        }
        await this._client.subscribe(channel, async (message) => {
            await callback(message);
        });
    }
    async registerChannels(channels) {
        for await (const channel of channels) {
            await this._registerChannel(channel.getName(), async (message) => {
                try {
                    const data = JSON.parse(message);
                    await channel.listen(data);
                }
                catch (e) {
                    Logger.getLogger().error('RedisClient::registerChannels: Redis client channel resive data parse error!', e);
                }
            });
        }
    }
    async sendChannel(channel, data) {
        await this._client.publish(channel, data);
    }
    isConnected() {
        try {
            return this._client.isOpen && this._client.isReady;
        }
        catch {
            return false;
        }
    }
    _buildKey(key, namespace) {
        if (!namespace) {
            return key;
        }
        const normalizedNs = namespace.endsWith(':') ? namespace : `${namespace}:`;
        return `${normalizedNs}${key}`;
    }
    async get(key, namespace) {
        const rkey = this._buildKey(key, namespace);
        const raw = await this._client.get(rkey);
        if (!raw) {
            return null;
        }
        try {
            return JSON.parse(raw);
        }
        catch {
            return null;
        }
    }
    async set(key, value, namespace, ttlMs) {
        const rkey = this._buildKey(key, namespace);
        if (ttlMs && ttlMs > 0) {
            await this._client.set(rkey, JSON.stringify(value), { PX: ttlMs });
        }
        else {
            await this._client.set(rkey, JSON.stringify(value));
        }
    }
    async setIfAbsent(key, value, namespace, ttlMs) {
        const rkey = this._buildKey(key, namespace);
        const opts = { NX: true };
        if (ttlMs && ttlMs > 0) {
            opts.PX = ttlMs;
        }
        const result = await this._client.set(rkey, JSON.stringify(value), opts);
        return result === 'OK';
    }
    async compareAndSet(key, expected, next, namespace, ttlMs) {
        const rkey = this._buildKey(key, namespace);
        const script = 'if redis.call("get", KEYS[1]) == ARGV[1] then ' +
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
    async deleteIfEqual(key, expected, namespace) {
        const rkey = this._buildKey(key, namespace);
        const script = 'if redis.call("get", KEYS[1]) == ARGV[1] then ' +
            'return redis.call("del", KEYS[1]) ' +
            'else return 0 end';
        const result = await this._client.eval(script, {
            keys: [rkey],
            arguments: [JSON.stringify(expected)]
        });
        return result === 1;
    }
    async increment(key, windowMs, namespace) {
        const rkey = this._buildKey(key, namespace);
        const script = 'local c = redis.call("incr", KEYS[1]) ' +
            'local t = redis.call("pttl", KEYS[1]) ' +
            'if c == 1 or t < 0 then ' +
            'redis.call("pexpire", KEYS[1], tonumber(ARGV[1])) ' +
            't = tonumber(ARGV[1]) ' +
            'end ' +
            'return {c, t}';
        const result = await this._client.eval(script, {
            keys: [rkey],
            arguments: [String(windowMs)]
        });
        return {
            count: Number(result[0]),
            ttlMs: Number(result[1])
        };
    }
    async decrement(key, namespace) {
        const rkey = this._buildKey(key, namespace);
        const script = 'local v = tonumber(redis.call("get", KEYS[1]) or "0") ' +
            'if v and v > 0 then redis.call("decr", KEYS[1]) end ' +
            'return 0';
        await this._client.eval(script, {
            keys: [rkey],
            arguments: []
        });
    }
    async time() {
        const [seconds, microseconds] = await this._client.time();
        return (Number(seconds) * 1000) + Math.floor(Number(microseconds) / 1000);
    }
    async scanKeys(pattern) {
        if (!this.isConnected()) {
            return [];
        }
        const keys = [];
        for await (const batch of this._client.scanIterator({ MATCH: pattern })) {
            keys.push(...batch);
        }
        return keys;
    }
    async delete(key, namespace) {
        const rkey = this._buildKey(key, namespace);
        await this._client.del(rkey);
    }
    async unlink(key, namespace) {
        const rkey = this._buildKey(key, namespace);
        await this._client.unlink(rkey);
    }
    async has(key, namespace) {
        const rkey = this._buildKey(key, namespace);
        const exists = await this._client.exists(rkey);
        return exists === 1;
    }
    async clearAll() {
        await this._client.flushDb();
    }
    async clearNamespace(namespace) {
        if (!this.isConnected()) {
            return;
        }
        const keys = [];
        for await (const batch of this._client.scanIterator({ MATCH: `${namespace}:*` })) {
            keys.push(...batch);
        }
        if (keys.length > 0) {
            await this._client.unlink(keys);
        }
    }
}
//# sourceMappingURL=RedisClient.js.map