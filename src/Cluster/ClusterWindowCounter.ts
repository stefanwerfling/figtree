import {getClusterSharedStore} from './getClusterSharedStore.js';

/**
 * Counter per key in a fixed window that starts with the first hit (e.g. failed sign-ins per user). In a cluster the
 * count lives in the cluster SharedStore (atomic `increment`), so a client gets no extra tries by landing on another
 * worker; without a cluster it is kept in this process.
 *
 * @example
 *   const failures = new ClusterWindowCounter('auth-fail:', 15 * 60_000);
 *   if (await failures.count(username) >= 5) { throw new Error('blocked'); }
 *   await failures.add(username);
 */
export class ClusterWindowCounter {

    /**
     * Local entries above which expired ones are pruned
     */
    public static readonly PRUNE_ABOVE = 10_000;

    /**
     * Local counts (without cluster)
     * @private
     */
    private readonly _local: Map<string, {count: number; until: number;}> = new Map();

    /**
     * Key prefix in the shared store
     * @private
     */
    private readonly _prefix: string;

    /**
     * Window length (ms)
     * @private
     */
    private readonly _windowMs: number;

    /**
     * Constructor
     * @param {string} prefix key prefix in the shared store
     * @param {number} windowMs window length (ms)
     */
    public constructor(prefix: string, windowMs: number) {
        this._prefix = prefix;
        this._windowMs = windowMs;
    }

    /**
     * Hits in the current window
     * @param {string} key
     * @return {number}
     */
    public async count(key: string): Promise<number> {
        const store = getClusterSharedStore();

        if (store) {
            const value = await store.get<number>(`${this._prefix}${key}`);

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

    /**
     * Count a hit
     * @param {string} key
     * @return {number} hits in the window now
     */
    public async add(key: string): Promise<number> {
        const store = getClusterSharedStore();

        if (store) {
            return (await store.increment(`${this._prefix}${key}`, this._windowMs)).count;
        }

        const now = Date.now();
        const entry = this._local.get(key);

        if (!entry || entry.until <= now) {
            this._prune(now);
            this._local.set(key, {count: 1, until: now + this._windowMs});
            return 1;
        }

        entry.count++;

        return entry.count;
    }

    /**
     * Forget the hits of a key (e.g. after a successful sign-in)
     * @param {string} key
     */
    public async reset(key: string): Promise<void> {
        const store = getClusterSharedStore();

        if (store) {
            await store.delete(`${this._prefix}${key}`);
            return;
        }

        this._local.delete(key);
    }

    /**
     * Drop expired local entries
     * @param {number} now
     * @private
     */
    private _prune(now: number): void {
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