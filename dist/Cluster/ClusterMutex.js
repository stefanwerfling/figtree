import { Logger } from '../Logger/Logger.js';
import { getClusterSharedStore } from './getClusterSharedStore.js';
export class ClusterMutex {
    static DEFAULT_TTL_MS = 30_000;
    static DEFAULT_RETRY_MS = 100;
    static async runIfCluster(name, fn, options) {
        const store = getClusterSharedStore();
        if (store === null) {
            return fn();
        }
        return new ClusterMutex(store, name, options).run(fn);
    }
    _store;
    _name;
    _ttlMs;
    _retryMs;
    _maxWaitMs;
    constructor(store, name, options) {
        this._store = store;
        this._name = name;
        this._ttlMs = options?.ttlMs ?? ClusterMutex.DEFAULT_TTL_MS;
        this._retryMs = options?.retryMs ?? ClusterMutex.DEFAULT_RETRY_MS;
        this._maxWaitMs = options?.maxWaitMs ?? 0;
    }
    getName() {
        return this._name;
    }
    async run(fn) {
        const lease = this._store.createLease(this._name, { ttlMs: this._ttlMs });
        const until = this._maxWaitMs > 0 ? Date.now() + this._maxWaitMs : 0;
        while (!await lease.acquire()) {
            if (until > 0 && Date.now() >= until) {
                throw new Error(`ClusterMutex: "${this._name}" still held by another worker after ${this._maxWaitMs} ms`);
            }
            await new Promise((resolve) => {
                setTimeout(resolve, this._retryMs);
            });
        }
        const renew = setInterval(() => {
            lease.renew().then((held) => {
                if (!held) {
                    Logger.getLogger().warn?.(`ClusterMutex: lease "${this._name}" lost while running`);
                }
            }).catch((e) => {
                Logger.getLogger().warn?.(`ClusterMutex: renewing "${this._name}" failed`, e);
            });
        }, Math.max(1, Math.floor(this._ttlMs / 3)));
        try {
            return await fn();
        }
        finally {
            clearInterval(renew);
            await lease.release().catch((e) => {
                Logger.getLogger().warn?.(`ClusterMutex: releasing "${this._name}" failed`, e);
            });
        }
    }
}
//# sourceMappingURL=ClusterMutex.js.map