import { getClusterSharedStore } from './getClusterSharedStore.js';
export class ClusterWindowCounter {
    static PRUNE_ABOVE = 10_000;
    _local = new Map();
    _prefix;
    _windowMs;
    constructor(prefix, windowMs) {
        this._prefix = prefix;
        this._windowMs = windowMs;
    }
    async count(key) {
        const store = getClusterSharedStore();
        if (store) {
            const value = await store.get(`${this._prefix}${key}`);
            return typeof value === 'number' ? value : 0;
        }
        const entry = this._local.get(key);
        if (!entry) {
            return 0;
        }
        if (entry.until <= Date.now()) {
            this._local.delete(key);
            return 0;
        }
        return entry.count;
    }
    async add(key) {
        const store = getClusterSharedStore();
        if (store) {
            return (await store.increment(`${this._prefix}${key}`, this._windowMs)).count;
        }
        const now = Date.now();
        const entry = this._local.get(key);
        if (!entry || entry.until <= now) {
            this._prune(now);
            this._local.set(key, { count: 1, until: now + this._windowMs });
            return 1;
        }
        entry.count++;
        return entry.count;
    }
    async reset(key) {
        const store = getClusterSharedStore();
        if (store) {
            await store.delete(`${this._prefix}${key}`);
            return;
        }
        this._local.delete(key);
    }
    _prune(now) {
        if (this._local.size < ClusterWindowCounter.PRUNE_ABOVE) {
            return;
        }
        for (const [key, entry] of this._local) {
            if (entry.until <= now) {
                this._local.delete(key);
            }
        }
    }
}
//# sourceMappingURL=ClusterWindowCounter.js.map