import {ServiceStatus} from 'figtree-schemas';
import {DBBatchInserter} from '../../Db/MariaDb/DBBatchInserter.js';
import {ServiceAbstract} from '../../Service/ServiceAbstract.js';
import {MariaDBService} from './MariaDBService.js';

/**
 * Flushes all `DBBatchInserter`s every `flushEveryMs` and once more on stop (shutdown).
 *
 * @example
 *   this._serviceManager.add(new DBBatchWriteService());
 */
export class DBBatchWriteService extends ServiceAbstract {

    /**
     * Name of the service
     */
    public static NAME = 'db-batch-write';

    /**
     * Default flush interval (ms)
     */
    public static readonly DEFAULT_FLUSH_EVERY_MS = 1000;

    /**
     * Flush interval (ms)
     * @private
     */
    private readonly _flushEveryMs: number;

    /**
     * Flush timer
     * @private
     */
    private _timer: NodeJS.Timeout | null = null;

    /**
     * Constructor
     * @param {number} flushEveryMs
     * @param {string[]} serviceDependencies default: the MariaDB service
     */
    public constructor(flushEveryMs: number = DBBatchWriteService.DEFAULT_FLUSH_EVERY_MS, serviceDependencies: string[] = [MariaDBService.NAME]) {
        super(DBBatchWriteService.NAME, serviceDependencies);
        this._flushEveryMs = flushEveryMs;
    }

    /**
     * Start
     */
    public override async start(): Promise<void> {
        if (this._timer === null) {
            this._timer = setInterval(() => {
                DBBatchInserter.flushAll().catch((e: unknown) => {
                    this.getLogger().error('DBBatchWriteService: flush failed', e);
                });
            }, this._flushEveryMs);
        }

        this._status = ServiceStatus.Success;
    }

    /**
     * Stop (writes what is left)
     */
    public override async stop(): Promise<void> {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }

        await DBBatchInserter.flushAll();
        this._status = ServiceStatus.None;
    }

}