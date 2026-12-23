import { MemoryStore } from 'express-rate-limit';
import { getClusterSharedStore } from '../../Cluster/getClusterSharedStore.js';
export class SharedStoreRateLimitStore {
    prefix;
    localKeys = false;
    _explicitStore;
    _windowMs = 60_000;
    _options = null;
    _memoryStore = null;
    constructor(options) {
        this.prefix = options.prefix;
        this._explicitStore = options.sharedStore ?? null;
    }
    init(options) {
        this._options = options;
        this._windowMs = options.windowMs;
    }
    async increment(key) {
        const shared = this._sharedStore();
        if (shared === null) {
            return this._memory().increment(key);
        }
        const res = await shared.increment(this._key(key), this._windowMs);
        return {
            totalHits: res.count,
            resetTime: new Date(res.resetAt)
        };
    }
    async decrement(key) {
        const shared = this._sharedStore();
        if (shared === null) {
            return this._memory().decrement(key);
        }
        return shared.decrement(this._key(key));
    }
    async resetKey(key) {
        const shared = this._sharedStore();
        if (shared === null) {
            return this._memory().resetKey(key);
        }
        return shared.delete(this._key(key));
    }
    shutdown() {
        this._memoryStore?.shutdown();
        this._memoryStore = null;
    }
    isShared() {
        return this._sharedStore() !== null;
    }
    _sharedStore() {
        return this._explicitStore ?? getClusterSharedStore();
    }
    _memory() {
        if (this._memoryStore === null) {
            this._memoryStore = new MemoryStore();
            this._memoryStore.init(this._options ?? { windowMs: this._windowMs });
        }
        return this._memoryStore;
    }
    _key(key) {
        return `${this.prefix}${key}`;
    }
}
//# sourceMappingURL=SharedStoreRateLimitStore.js.map