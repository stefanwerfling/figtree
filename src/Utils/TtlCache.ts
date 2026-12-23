/**
 * Small in-memory cache with a lifetime per entry, a size limit (oldest entry dropped first) and a generation:
 * a value whose load started before `clear()` is not stored afterwards, so an invalidation is never undone by a
 * load that was already running.
 *
 * @example
 *   const users = new TtlCache<string, User | null>(10_000);
 *   const user = await users.get(unid, async() => repo.findOne(unid));
 *   users.clear();   // e.g. on a change event
 */
export class TtlCache<K, V> {

    /**
     * Default entry limit
     */
    public static readonly DEFAULT_MAX_ENTRIES = 10_000;

    /**
     * Entries in insertion order
     * @private
     */
    private readonly _entries: Map<K, {at: number; value: V;}> = new Map();

    /**
     * Bumped by clear()
     * @private
     */
    private _generation: number = 0;

    /**
     * Lifetime of an entry (ms)
     * @private
     */
    private readonly _ttlMs: number;

    /**
     * Entries kept at most
     * @private
     */
    private readonly _maxEntries: number;

    /**
     * Constructor
     * @param {number} ttlMs lifetime of an entry (ms)
     * @param {number} maxEntries entries kept at most
     */
    public constructor(ttlMs: number, maxEntries: number = TtlCache.DEFAULT_MAX_ENTRIES) {
        this._ttlMs = ttlMs;
        this._maxEntries = maxEntries;
    }

    /**
     * Cached value, or the loaded one (stored unless clear() ran meanwhile)
     * @param {K} key
     * @param {Function} load
     * @return {V}
     */
    public async get(key: K, load: () => Promise<V>): Promise<V> {
        const now = Date.now();
        const hit = this._entries.get(key);

        if (hit && now - hit.at < this._ttlMs) {
            return hit.value;
        }

        const generation = this._generation;
        const value = await load();

        if (generation === this._generation) {
            this._entries.delete(key);

            if (this._entries.size >= this._maxEntries) {
                const oldest = this._entries.keys().next();

                if (!oldest.done) {
                    this._entries.delete(oldest.value);
                }
            }

            this._entries.set(key, {at: now, value: value});
        }

        return value;
    }

    /**
     * Drop one entry
     * @param {K} key
     */
    public delete(key: K): void {
        this._entries.delete(key);
    }

    /**
     * Drop everything (also loads that are still running)
     */
    public clear(): void {
        this._generation++;
        this._entries.clear();
    }

    /**
     * Number of entries
     * @return {number}
     */
    public size(): number {
        return this._entries.size;
    }

}