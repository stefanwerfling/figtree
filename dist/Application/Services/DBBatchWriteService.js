import { ServiceStatus } from 'figtree-schemas';
import { DBBatchInserter } from '../../Db/MariaDb/DBBatchInserter.js';
import { ServiceAbstract } from '../../Service/ServiceAbstract.js';
import { MariaDBService } from './MariaDBService.js';
export class DBBatchWriteService extends ServiceAbstract {
    static NAME = 'db-batch-write';
    static DEFAULT_FLUSH_EVERY_MS = 1000;
    _flushEveryMs;
    _timer = null;
    constructor(flushEveryMs = DBBatchWriteService.DEFAULT_FLUSH_EVERY_MS, serviceDependencies = [MariaDBService.NAME]) {
        super(DBBatchWriteService.NAME, serviceDependencies);
        this._flushEveryMs = flushEveryMs;
    }
    async start() {
        if (this._timer === null) {
            this._timer = setInterval(() => {
                DBBatchInserter.flushAll().catch((e) => {
                    this.getLogger().error('DBBatchWriteService: flush failed', e);
                });
            }, this._flushEveryMs);
        }
        this._status = ServiceStatus.Success;
    }
    async stop() {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
        await DBBatchInserter.flushAll();
        this._status = ServiceStatus.None;
    }
}
//# sourceMappingURL=DBBatchWriteService.js.map