import {Logger} from '../Logger/Logger.js';
import {SharedStore} from '../SharedStore/SharedStore.js';
import {getClusterSharedStore} from './getClusterSharedStore.js';

/**
 * Options of a `ClusterMutex`.
 */
export type ClusterMutexOptions = {
    /**
     * Lease time-to-live (ms). The lease is renewed every `ttlMs / 3` while the function runs, so a crashed
     * holder blocks the others for at most this long. Default 30000.
     */
    ttlMs?: number;
    /**
     * Pause between two acquire attempts while another holder is active (ms). Default 100.
     */
    retryMs?: number;
    /**
     * Give up waiting after this many ms and reject; 0 waits without limit. Default 0.
     */
    maxWaitMs?: number;
};

/**
 * Cluster-wide mutual exclusion on top of a `ClusterLease`: waits until the lease is free, holds it (renewed)
 * while the function runs and releases it afterwards — also when the function throws.
 *
 * Every call takes its own lease, so two calls in the same process exclude each other as well. Without a cluster
 * store use `ClusterMutex.runIfCluster()`, which simply runs the function.
 *
 * @example
 *   const mutex = new ClusterMutex(store, 'app:storage');
 *   await mutex.run(async() => compactStorage());
 */
export class ClusterMutex {

    /**
     * Default lease TTL (ms)
     */
    public static readonly DEFAULT_TTL_MS = 30_000;

    /**
     * Default retry pause (ms)
     */
    public static readonly DEFAULT_RETRY_MS = 100;

    /**
     * Run fn under the mutex `name` of the cluster store, or directly when no cluster is set up
     * @param {string} name
     * @param {Function} fn
     * @param {ClusterMutexOptions} options
     * @return {T}
     * @template T
     */
    public static async runIfCluster<T>(name: string, fn: () => Promise<T>, options?: ClusterMutexOptions): Promise<T> {
        const store = getClusterSharedStore();

        if (store === null) {
            return fn();
        }

        return new ClusterMutex(store, name, options).run(fn);
    }

    /**
     * Store
     * @private
     */
    private readonly _store: SharedStore;

    /**
     * Lease name
     * @private
     */
    private readonly _name: string;

    /**
     * Lease TTL (ms)
     * @private
     */
    private readonly _ttlMs: number;

    /**
     * Retry pause (ms)
     * @private
     */
    private readonly _retryMs: number;

    /**
     * Max wait (ms, 0 = unlimited)
     * @private
     */
    private readonly _maxWaitMs: number;

    /**
     * Constructor
     * @param {SharedStore} store
     * @param {string} name
     * @param {ClusterMutexOptions} options
     */
    public constructor(store: SharedStore, name: string, options?: ClusterMutexOptions) {
        this._store = store;
        this._name = name;
        this._ttlMs = options?.ttlMs ?? ClusterMutex.DEFAULT_TTL_MS;
        this._retryMs = options?.retryMs ?? ClusterMutex.DEFAULT_RETRY_MS;
        this._maxWaitMs = options?.maxWaitMs ?? 0;
    }

    /**
     * Lease name
     * @return {string}
     */
    public getName(): string {
        return this._name;
    }

    /**
     * Wait for the lease, run fn while holding it, release it
     * @param {Function} fn
     * @return {T}
     * @template T
     */
    public async run<T>(fn: () => Promise<T>): Promise<T> {
        const lease = this._store.createLease(this._name, {ttlMs: this._ttlMs});
        const until = this._maxWaitMs > 0 ? Date.now() + this._maxWaitMs : 0;

        // eslint-disable-next-line no-await-in-loop -- retry until the other holder is done
        while (!await lease.acquire()) {
            if (until > 0 && Date.now() >= until) {
                throw new Error(`ClusterMutex: "${this._name}" still held by another worker after ${this._maxWaitMs} ms`);
            }

            // eslint-disable-next-line no-await-in-loop -- retry until the other holder is done
            await new Promise<void>((resolve) => {
                setTimeout(resolve, this._retryMs);
            });
        }

        const renew = setInterval(() => {
            lease.renew().then((held) => {
                if (!held) {
                    Logger.getLogger().warn?.(`ClusterMutex: lease "${this._name}" lost while running`);
                }
            }).catch((e: unknown) => {
                Logger.getLogger().warn?.(`ClusterMutex: renewing "${this._name}" failed`, e);
            });
        }, Math.max(1, Math.floor(this._ttlMs / 3)));

        try {
            return await fn();
        } finally {
            clearInterval(renew);

            await lease.release().catch((e: unknown) => {
                Logger.getLogger().warn?.(`ClusterMutex: releasing "${this._name}" failed`, e);
            });
        }
    }

}