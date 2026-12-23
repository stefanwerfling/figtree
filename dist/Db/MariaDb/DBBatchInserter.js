import { Logger } from '../../Logger/Logger.js';
export class DBBatchInserter {
    static DEFAULT_CHUNK = 500;
    static DEFAULT_MAX_PENDING = 50_000;
    static _all = [];
    static async flushAll() {
        await Promise.all(DBBatchInserter._all.map(async (b) => b.flush()));
    }
    _name;
    _repository;
    _chunk;
    _maxPending;
    _pending = [];
    _flushing = null;
    _dropped = 0;
    constructor(name, repository, options) {
        this._name = name;
        this._repository = repository;
        this._chunk = options?.chunk ?? DBBatchInserter.DEFAULT_CHUNK;
        this._maxPending = options?.maxPending ?? DBBatchInserter.DEFAULT_MAX_PENDING;
        DBBatchInserter._all.push(this);
    }
    add(row) {
        if (this._pending.length >= this._maxPending) {
            if (this._dropped % 1000 === 0) {
                Logger.getLogger().warn?.(`DBBatchInserter(${this._name}): ${this._pending.length} rows pending, dropping new rows`);
            }
            this._dropped++;
            return;
        }
        this._pending.push(row);
    }
    pending() {
        return this._pending.length;
    }
    dropped() {
        return this._dropped;
    }
    async flush() {
        this._flushing ??= this._write().finally(() => {
            this._flushing = null;
        });
        return this._flushing;
    }
    async _write() {
        while (this._pending.length > 0) {
            const rows = this._pending.splice(0, this._chunk);
            try {
                await (await this._repository()).insert(rows);
            }
            catch (e) {
                Logger.getLogger().error(`DBBatchInserter(${this._name}): could not write ${rows.length} rows`, e);
                this._pending.unshift(...rows);
                return;
            }
        }
    }
}
//# sourceMappingURL=DBBatchInserter.js.map