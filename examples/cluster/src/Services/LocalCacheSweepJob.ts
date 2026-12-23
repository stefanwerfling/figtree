import {ServiceImportance} from 'figtree-schemas';
import {Logger, ServiceJobAbstract} from 'figtree';

/**
 * Demo of a NON-exclusive cron job — clears a process-local cache, so it must
 * run on every worker. `_clusterExclusive = false` opts out of the cluster
 * lock; registered without a role filter.
 */
export class LocalCacheSweepJob extends ServiceJobAbstract {

    public static NAME = 'local_cache_sweep';

    protected override readonly _importance: ServiceImportance = ServiceImportance.Optional;

    /** Every 5 minutes. */
    protected override _cron: string = '*/5 * * * *';

    /** Every worker has its own cache → run everywhere. */
    protected override _clusterExclusive: boolean = false;

    public constructor() {
        super(LocalCacheSweepJob.NAME);
    }

    protected override async _execute(): Promise<void> {
        Logger.getLogger().info(`LocalCacheSweepJob swept the local cache in PID ${process.pid}`);
    }

}
