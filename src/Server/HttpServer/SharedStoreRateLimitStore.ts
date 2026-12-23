import {ClientRateLimitInfo, MemoryStore, Options, Store} from 'express-rate-limit';
import {getClusterSharedStore} from '../../Cluster/getClusterSharedStore.js';
import {SharedStore} from '../../SharedStore/SharedStore.js';

/**
 * Options for `SharedStoreRateLimitStore`.
 */
export type SharedStoreRateLimitStoreOptions = {
    /**
     * Key prefix inside the SharedStore. Must be unique per limiter, otherwise
     * two limiters share one counter. Example: `rl:http:`.
     */
    prefix: string;
    /**
     * Explicit SharedStore to use. When omitted, the cluster SharedStore
     * (`getClusterSharedStore()`) is resolved on every call; without a cluster
     * the store falls back to an in-process `MemoryStore`.
     */
    sharedStore?: SharedStore;
};

/**
 * express-rate-limit store backed by a FigTree `SharedStore`.
 *
 * Counters are shared by all workers (IPC) or all hosts (Redis), so the
 * configured limit is cluster-wide instead of per worker.
 *
 * The SharedStore is resolved lazily on every call: limiters are often created
 * while routes are registered, before `setupClusterRegistryFromConfig()` ran.
 * As long as no cluster store exists, an internal `MemoryStore` is used — the
 * same behavior as express-rate-limit's default.
 *
 * Create one instance per limiter (express-rate-limit rejects store reuse).
 */
export class SharedStoreRateLimitStore implements Store {

    /**
     * Key prefix — read by express-rate-limit's double-count validation.
     */
    public readonly prefix: string;

    /**
     * Keys are shared across processes when a cluster store is used.
     */
    public readonly localKeys = false;

    private readonly _explicitStore: SharedStore | null;
    private _windowMs = 60_000;
    private _options: Options | null = null;
    private _memoryStore: MemoryStore | null = null;

    /**
     * Constructor
     * @param {SharedStoreRateLimitStoreOptions} options
     */
    public constructor(options: SharedStoreRateLimitStoreOptions) {
        this.prefix = options.prefix;
        this._explicitStore = options.sharedStore ?? null;
    }

    /**
     * Called once by express-rate-limit with the limiter options.
     * @param {Options} options
     */
    public init(options: Options): void {
        this._options = options;
        this._windowMs = options.windowMs;
    }

    /**
     * Increment the hit counter of a client.
     * @param {string} key
     * @return {ClientRateLimitInfo}
     */
    public async increment(key: string): Promise<ClientRateLimitInfo> {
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

    /**
     * Decrement the hit counter of a client (skipSuccessfulRequests etc.).
     * @param {string} key
     */
    public async decrement(key: string): Promise<void> {
        const shared = this._sharedStore();

        if (shared === null) {
            return this._memory().decrement(key);
        }

        return shared.decrement(this._key(key));
    }

    /**
     * Reset the hit counter of a client.
     * @param {string} key
     */
    public async resetKey(key: string): Promise<void> {
        const shared = this._sharedStore();

        if (shared === null) {
            return this._memory().resetKey(key);
        }

        return shared.delete(this._key(key));
    }

    /**
     * Stop the fallback MemoryStore timer, if one was created.
     */
    public shutdown(): void {
        this._memoryStore?.shutdown();
        this._memoryStore = null;
    }

    /**
     * Is the store currently backed by a SharedStore (vs. the memory fallback)?
     * @return {boolean}
     */
    public isShared(): boolean {
        return this._sharedStore() !== null;
    }

    /**
     * Resolve the SharedStore for this call.
     * @return {SharedStore|null}
     * @private
     */
    private _sharedStore(): SharedStore | null {
        return this._explicitStore ?? getClusterSharedStore();
    }

    /**
     * Lazily create the in-process fallback store.
     * @return {MemoryStore}
     * @private
     */
    private _memory(): MemoryStore {
        if (this._memoryStore === null) {
            this._memoryStore = new MemoryStore();
            this._memoryStore.init(this._options ?? ({windowMs: this._windowMs} as Options));
        }

        return this._memoryStore;
    }

    /**
     * Build the storage key.
     * @param {string} key
     * @return {string}
     * @private
     */
    private _key(key: string): string {
        return `${this.prefix}${key}`;
    }

}