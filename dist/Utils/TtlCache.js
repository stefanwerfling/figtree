export class TtlCache {
    static DEFAULT_MAX_ENTRIES = 10_000;
    _entries = new Map();
    _generation = 0;
    _ttlMs;
    _maxEntries;
    constructor(ttlMs, maxEntries = TtlCache.DEFAULT_MAX_ENTRIES) {
        this._ttlMs = ttlMs;
        this._maxEntries = maxEntries;
    }
    async get(key, load) {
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
            this._entries.set(key, { at: now, value: value });
        }
        return value;
    }
    delete(key) {
        this._entries.delete(key);
    }
    clear() {
        this._generation++;
        this._entries.clear();
    }
    size() {
        return this._entries.size;
    }
}
//# sourceMappingURL=TtlCache.js.map