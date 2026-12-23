import cluster from 'cluster';
import { Logger } from '../Logger/Logger.js';
import { IPCLease } from './IPCLease.js';
import { SharedStore } from './SharedStore.js';
export class IPCSharedStore extends SharedStore {
    static DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
    static _primary = null;
    static async startPrimary() {
        if (IPCSharedStore._primary === null) {
            await new IPCSharedStore().init();
        }
        return IPCSharedStore._primary;
    }
    _requestTimeoutMs;
    constructor(options) {
        super();
        this._requestTimeoutMs = options?.requestTimeoutMs ?? IPCSharedStore.DEFAULT_REQUEST_TIMEOUT_MS;
    }
    _store = new Map();
    _ttlTimers = new Map();
    _expiresAt = new Map();
    _subscribers = new Map();
    async init() {
        if (cluster.isPrimary) {
            if (IPCSharedStore._primary !== null) {
                if (IPCSharedStore._primary !== this) {
                    Logger.getLogger().warn?.('IPCSharedStore::init: the master side is already running in another instance; this one does not answer workers.');
                }
                return;
            }
            IPCSharedStore._primary = this;
            cluster.on('message', (worker, msg) => {
                if (!msg || typeof msg !== 'object') {
                    return;
                }
                this._handlePrimaryMessage(worker, msg);
            });
        }
        else {
            process.on('message', (msg) => {
                if (!msg || typeof msg !== 'object') {
                    return;
                }
                if (msg.type === 'pubsub' && typeof msg.channel === 'string') {
                    this._dispatchLocalSubscribers(msg.channel, msg.value);
                }
            });
        }
    }
    _handlePrimaryMessage(worker, msg) {
        switch (msg.type) {
            case 'set':
                this._setLocal(msg.key, msg.value, msg.ttlMs);
                break;
            case 'delete':
                this._deleteLocal(msg.key);
                break;
            case 'clear':
                this._clearLocal();
                break;
            case 'get':
                worker.send({
                    type: 'getResponse',
                    requestId: msg.requestId,
                    key: msg.key,
                    value: this._store.get(msg.key)
                });
                break;
            case 'has':
                worker.send({
                    type: 'hasResponse',
                    requestId: msg.requestId,
                    key: msg.key,
                    value: this._store.has(msg.key)
                });
                break;
            case 'keys':
                worker.send({
                    type: 'keysResponse',
                    requestId: msg.requestId,
                    value: this._keysLocal(msg.prefix)
                });
                break;
            case 'setIfAbsent':
                worker.send({
                    type: 'setIfAbsentResponse',
                    requestId: msg.requestId,
                    value: this._setIfAbsentLocal(msg.key, msg.value, msg.ttlMs)
                });
                break;
            case 'compareAndSet':
                worker.send({
                    type: 'compareAndSetResponse',
                    requestId: msg.requestId,
                    value: this._compareAndSetLocal(msg.key, msg.expected, msg.value, msg.ttlMs)
                });
                break;
            case 'deleteIfEqual':
                worker.send({
                    type: 'deleteIfEqualResponse',
                    requestId: msg.requestId,
                    value: this._deleteIfEqualLocal(msg.key, msg.expected)
                });
                break;
            case 'increment':
                worker.send({
                    type: 'incrementResponse',
                    requestId: msg.requestId,
                    value: this._incrementLocal(msg.key, msg.ttlMs)
                });
                break;
            case 'decrement':
                this._decrementLocal(msg.key);
                break;
            case 'publish':
                this._fanOutPublish(msg.channel, msg.value);
                break;
            default:
                break;
        }
    }
    _setIfAbsentLocal(key, value, ttlMs) {
        if (this._store.has(key)) {
            return false;
        }
        this._setLocal(key, value, ttlMs);
        return true;
    }
    _compareAndSetLocal(key, expected, next, ttlMs) {
        if (!this._store.has(key)) {
            return false;
        }
        const current = this._store.get(key);
        if (current !== expected) {
            return false;
        }
        this._setLocal(key, next, ttlMs);
        return true;
    }
    _deleteIfEqualLocal(key, expected) {
        if (!this._store.has(key)) {
            return false;
        }
        const current = this._store.get(key);
        if (current !== expected) {
            return false;
        }
        this._deleteLocal(key);
        return true;
    }
    _incrementLocal(key, windowMs) {
        const current = this._store.get(key);
        const expiresAt = this._expiresAt.get(key);
        if (typeof current !== 'number' || expiresAt === undefined) {
            this._setLocal(key, 1, windowMs);
            return {
                count: 1,
                resetAt: this._expiresAt.get(key) ?? Date.now() + windowMs
            };
        }
        const next = current + 1;
        this._store.set(key, next);
        return {
            count: next,
            resetAt: expiresAt
        };
    }
    _decrementLocal(key) {
        const current = this._store.get(key);
        if (typeof current === 'number' && current > 0) {
            this._store.set(key, current - 1);
        }
    }
    _setLocal(key, value, ttlMs) {
        this._store.set(key, value);
        const previousTimer = this._ttlTimers.get(key);
        if (previousTimer) {
            clearTimeout(previousTimer);
            this._ttlTimers.delete(key);
        }
        this._expiresAt.delete(key);
        if (ttlMs && ttlMs > 0) {
            const timer = setTimeout(() => {
                this._store.delete(key);
                this._ttlTimers.delete(key);
                this._expiresAt.delete(key);
            }, ttlMs);
            this._ttlTimers.set(key, timer);
            this._expiresAt.set(key, Date.now() + ttlMs);
        }
    }
    _deleteLocal(key) {
        this._store.delete(key);
        this._expiresAt.delete(key);
        const timer = this._ttlTimers.get(key);
        if (timer) {
            clearTimeout(timer);
            this._ttlTimers.delete(key);
        }
    }
    _clearLocal() {
        for (const timer of this._ttlTimers.values()) {
            clearTimeout(timer);
        }
        this._ttlTimers.clear();
        this._expiresAt.clear();
        this._store.clear();
    }
    _keysLocal(prefix) {
        const all = Array.from(this._store.keys());
        if (!prefix) {
            return all;
        }
        return all.filter((k) => k.startsWith(prefix));
    }
    _sendAndWait(type, payload = {}) {
        return new Promise((resolve, reject) => {
            const requestId = Math.random().toString(36).substring(2);
            let timer = null;
            const handler = (msg) => {
                if (msg && msg.requestId === requestId) {
                    process.off('message', handler);
                    if (timer) {
                        clearTimeout(timer);
                    }
                    resolve(msg.value);
                }
            };
            timer = setTimeout(() => {
                process.off('message', handler);
                reject(new Error(`IPCSharedStore: no answer from the cluster master for "${type}" within ${this._requestTimeoutMs} ms ` +
                    '(is the master side running? see IPCSharedStore.startPrimary())'));
            }, this._requestTimeoutMs);
            process.on('message', handler);
            process.send?.({ ...payload, type: type, requestId: requestId });
        });
    }
    async get(key) {
        if (cluster.isPrimary) {
            return this._store.get(key);
        }
        return this._sendAndWait('get', { key: key });
    }
    async set(key, value, ttlMs) {
        if (cluster.isPrimary) {
            this._setLocal(key, value, ttlMs);
        }
        else {
            process.send?.({ type: 'set', key: key, value: value, ttlMs: ttlMs });
        }
    }
    async delete(key) {
        if (cluster.isPrimary) {
            this._deleteLocal(key);
        }
        else {
            process.send?.({ type: 'delete', key: key });
        }
    }
    async has(key) {
        if (cluster.isPrimary) {
            return this._store.has(key);
        }
        return this._sendAndWait('has', { key: key });
    }
    async clear() {
        if (cluster.isPrimary) {
            this._clearLocal();
        }
        else {
            process.send?.({ type: 'clear' });
        }
    }
    async keys(prefix) {
        if (cluster.isPrimary) {
            return this._keysLocal(prefix);
        }
        return this._sendAndWait('keys', { prefix: prefix });
    }
    async increment(key, windowMs) {
        if (cluster.isPrimary) {
            return this._incrementLocal(key, windowMs);
        }
        return this._sendAndWait('increment', { key: key, ttlMs: windowMs });
    }
    async decrement(key) {
        if (cluster.isPrimary) {
            this._decrementLocal(key);
        }
        else {
            process.send?.({ type: 'decrement', key: key });
        }
    }
    async publish(channel, message) {
        if (cluster.isPrimary) {
            this._fanOutPublish(channel, message);
        }
        else {
            process.send?.({ type: 'publish', channel: channel, value: message });
        }
    }
    async subscribe(channel, callback) {
        let set = this._subscribers.get(channel);
        if (!set) {
            set = new Set();
            this._subscribers.set(channel, set);
        }
        set.add(callback);
    }
    async unsubscribe(channel, callback) {
        if (!callback) {
            this._subscribers.delete(channel);
            return;
        }
        const set = this._subscribers.get(channel);
        if (set) {
            set.delete(callback);
            if (set.size === 0) {
                this._subscribers.delete(channel);
            }
        }
    }
    async _setIfAbsent(key, value, ttlMs) {
        if (cluster.isPrimary) {
            return this._setIfAbsentLocal(key, value, ttlMs);
        }
        return this._sendAndWait('setIfAbsent', { key: key, value: value, ttlMs: ttlMs });
    }
    async _compareAndSet(key, expected, next, ttlMs) {
        if (cluster.isPrimary) {
            return this._compareAndSetLocal(key, expected, next, ttlMs);
        }
        return this._sendAndWait('compareAndSet', { key: key, expected: expected, value: next, ttlMs: ttlMs });
    }
    async _deleteIfEqual(key, expected) {
        if (cluster.isPrimary) {
            return this._deleteIfEqualLocal(key, expected);
        }
        return this._sendAndWait('deleteIfEqual', { key: key, expected: expected });
    }
    createLease(name, options) {
        return new IPCLease(this, name, options);
    }
    _fanOutPublish(channel, message) {
        for (const w of Object.values(cluster.workers ?? {})) {
            if (!w || w.isDead()) {
                continue;
            }
            try {
                w.send({ type: 'pubsub', channel: channel, value: message });
            }
            catch (err) {
                Logger.getLogger().warn?.('IPCSharedStore::publish: failed to deliver to worker', err);
            }
        }
        this._dispatchLocalSubscribers(channel, message);
    }
    _dispatchLocalSubscribers(channel, message) {
        const set = this._subscribers.get(channel);
        if (!set || set.size === 0) {
            return;
        }
        for (const cb of set) {
            try {
                const ret = cb(message);
                if (ret instanceof Promise) {
                    ret.catch((err) => {
                        Logger.getLogger().error?.(`IPCSharedStore::subscriber error on '${channel}':`, err);
                    });
                }
            }
            catch (err) {
                Logger.getLogger().error?.(`IPCSharedStore::subscriber error on '${channel}':`, err);
            }
        }
    }
}
//# sourceMappingURL=IPCSharedStore.js.map