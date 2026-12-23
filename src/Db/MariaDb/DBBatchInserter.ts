import {ObjectLiteral, Repository} from 'typeorm';
import {Logger} from '../../Logger/Logger.js';

/**
 * Collects rows (e.g. access logs) and writes them with multi-row INSERTs instead of one INSERT per request.
 * `DBBatchWriteService` flushes all inserters every second and on shutdown; a row is visible about a second later.
 * A failed flush keeps the rows for the next one; above `maxPending` new rows are dropped (database gone for long).
 *
 * @example
 *   public static readonly ROWS = new DBBatchInserter<AccessLog>('access_log', async() => AccessLogRepository.getInstance().getRepository());
 *   AccessLog.ROWS.add(row);
 */
export class DBBatchInserter<T extends ObjectLiteral> {

    /**
     * Default rows per INSERT
     */
    public static readonly DEFAULT_CHUNK = 500;

    /**
     * Default pending rows kept at most
     */
    public static readonly DEFAULT_MAX_PENDING = 50_000;

    /**
     * All inserters (flushed by DBBatchWriteService)
     * @private
     */
    private static _all: DBBatchInserter<ObjectLiteral>[] = [];

    /**
     * Flush every inserter (never throws)
     */
    public static async flushAll(): Promise<void> {
        await Promise.all(DBBatchInserter._all.map(async(b) => b.flush()));
    }

    /**
     * Name for log messages
     * @private
     */
    private readonly _name: string;

    /**
     * Repository of the entity
     * @private
     */
    private readonly _repository: () => Promise<Repository<T>>;

    /**
     * Rows per INSERT
     * @private
     */
    private readonly _chunk: number;

    /**
     * Pending rows kept at most
     * @private
     */
    private readonly _maxPending: number;

    /**
     * Pending rows
     * @private
     */
    private _pending: T[] = [];

    /**
     * Running flush
     * @private
     */
    private _flushing: Promise<void> | null = null;

    /**
     * Rows dropped since start
     * @private
     */
    private _dropped: number = 0;

    /**
     * Constructor (registers the inserter for flushAll)
     * @param {string} name for log messages
     * @param {Function} repository repository of the entity
     * @param {object} options chunk: rows per INSERT, maxPending: pending rows kept at most
     */
    public constructor(name: string, repository: () => Promise<Repository<T>>, options?: {chunk?: number; maxPending?: number;}) {
        this._name = name;
        this._repository = repository;
        this._chunk = options?.chunk ?? DBBatchInserter.DEFAULT_CHUNK;
        this._maxPending = options?.maxPending ?? DBBatchInserter.DEFAULT_MAX_PENDING;

        DBBatchInserter._all.push(this as unknown as DBBatchInserter<ObjectLiteral>);
    }

    /**
     * Queue a row
     * @param {T} row
     */
    public add(row: T): void {
        if (this._pending.length >= this._maxPending) {
            if (this._dropped % 1000 === 0) {
                Logger.getLogger().warn?.(`DBBatchInserter(${this._name}): ${this._pending.length} rows pending, dropping new rows`);
            }

            this._dropped++;
            return;
        }

        this._pending.push(row);
    }

    /**
     * Number of pending rows
     * @return {number}
     */
    public pending(): number {
        return this._pending.length;
    }

    /**
     * Rows dropped since start
     * @return {number}
     */
    public dropped(): number {
        return this._dropped;
    }

    /**
     * Write the pending rows (never throws; failed rows are kept for the next flush)
     */
    public async flush(): Promise<void> {
        this._flushing ??= this._write().finally(() => {
            this._flushing = null;
        });

        return this._flushing;
    }

    /**
     * Write in chunks
     * @private
     */
    private async _write(): Promise<void> {
        while (this._pending.length > 0) {
            const rows = this._pending.splice(0, this._chunk);

            try {
                // eslint-disable-next-line no-await-in-loop -- chunks one after the other
                await (await this._repository()).insert(rows as never);
            } catch (e) {
                Logger.getLogger().error(`DBBatchInserter(${this._name}): could not write ${rows.length} rows`, e);
                this._pending.unshift(...rows);
                return;
            }
        }
    }

}