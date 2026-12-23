export declare class TtlCache<K, V> {
    static readonly DEFAULT_MAX_ENTRIES = 10000;
    private readonly _entries;
    private _generation;
    private readonly _ttlMs;
    private readonly _maxEntries;
    constructor(ttlMs: number, maxEntries?: number);
    get(key: K, load: () => Promise<V>): Promise<V>;
    delete(key: K): void;
    clear(): void;
    size(): number;
}
