import {ServiceImportance} from 'figtree-schemas';
import {Logger, ServiceJobAbstract} from 'figtree';

/**
 * Demo cron job — fires every minute and logs.
 *
 * Registered with the `['cron']` role filter so it only runs on cron workers.
 * Cron jobs are cluster-exclusive by default (`ClusterJobCoordinator`): with
 * several cron workers — on one host (IPC) or many hosts (Redis) — every tick
 * runs exactly once, and a run never overlaps with the next tick.
 */
export class HelloCronJob extends ServiceJobAbstract {

    public static NAME = 'hello_cron';

    protected override readonly _importance: ServiceImportance = ServiceImportance.Optional;

    /** Every minute. */
    protected override _cron: string = '* * * * *';

    public constructor() {
        super(HelloCronJob.NAME);
    }

    protected override async _execute(): Promise<void> {
        Logger.getLogger().info(`HelloCronJob fired in PID ${process.pid}`);
    }

}