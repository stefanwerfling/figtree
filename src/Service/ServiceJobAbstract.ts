import {ServiceStatus, ServiceType} from 'figtree-schemas';
import {ClusterJob, ClusterJobBodyResult, ClusterJobRunOutcome} from '../Cluster/ClusterJob.js';
import {
    CLUSTER_JOB_DEFAULT_MIN_HOLD_MS,
    CLUSTER_JOB_DEFAULT_TTL_MS,
    ClusterJobCoordinator
} from '../Cluster/ClusterJobCoordinator.js';
import {CronScheduler} from '../Utils/Cron/CronScheduler.js';
import {ServiceAbstract} from './ServiceAbstract.js';

/**
 * Service job abstract
 */
export abstract class ServiceJobAbstract extends ServiceAbstract implements ClusterJob {

    /**
     * Scheduler job
     * @protected
     */
    protected _scheduler: CronScheduler|null = null;

    /**
     * Last run
     * @protected
     */
    protected _lastRun: Date | null = null;

    /**
     * Default cron expression
     * @protected
     */
    protected _cron: string = '*/15 * * * *';

    /**
     * Service type override
     */
    protected _type = ServiceType.scheduler;

    /**
     * Status scheduler
     * @protected
     */
    protected _statusScheduler: ServiceStatus = ServiceStatus.None;

    /**
     * in process scheduler
     * @protected
     */
    protected _inProcessScheduler: boolean = false;

    /**
     * Wall-clock time of the last successful tick. Distinct from
     * `_lastRun` (which is set whether the tick threw or not) — this
     * answers "when did the service last actually work?".
     * @protected
     */
    protected _lastSuccessAt: Date | null = null;

    /**
     * Duration of the most recent tick in milliseconds. Null before
     * the first tick. Set in the `finally` block so failed runs are
     * timed too.
     * @protected
     */
    protected _lastDurationMs: number | null = null;

    /**
     * Number of cron ticks (success + failure) since the most recent
     * call to `start()`. Reset on each start.
     * @protected
     */
    protected _runCount: number = 0;

    /**
     * Subset of `_runCount` whose `_execute()` threw. Reset on each
     * start.
     * @protected
     */
    protected _failCount: number = 0;

    /**
     * Ticks skipped because another worker held the job's cluster lock (or
     * the shared store failed). Reset on each start.
     * @protected
     */
    protected _skipCount: number = 0;

    /**
     * Run at most once at a time cluster-wide when a cluster SharedStore is
     * set up (see `ClusterJobCoordinator`). Set to `false` for jobs that must
     * run on every worker (e.g. clearing a process-local cache). Without a
     * cluster this flag has no effect.
     * @protected
     */
    protected _clusterExclusive: boolean = true;

    /**
     * Cluster lock TTL while the job runs — renewed every ttl/3, so long runs
     * are fine. Only relevant for how fast a crashed host's lock expires.
     * @protected
     */
    protected _clusterLockTtlMs: number = CLUSTER_JOB_DEFAULT_TTL_MS;

    /**
     * Minimum time the cluster lock is held after a run started, so a host
     * whose clock lags behind does not start the same tick again. Capped
     * automatically at half the cron period (and at half the lock TTL).
     * @protected
     */
    protected _clusterLockMinHoldMs: number = CLUSTER_JOB_DEFAULT_MIN_HOLD_MS;

    /**
     * constructor
     * @param {string} serviceName
     * @param {string[]} serviceDependencies
     */
    public constructor(serviceName?: string, serviceDependencies?: string[]) {
        super(serviceName, serviceDependencies);
    }

    /**
     * Return, is scheduler in process
     * @returns {boolean}
     */
    public isProcessScheduler(): boolean {
        return this._inProcessScheduler;
    }

    /**
     * Return the scheduler status
     * @return {ServiceStatus}
     */
    public getStatusScheduler(): ServiceStatus {
        return this._statusScheduler;
    }

    /**
     * _execute for scheduler
     * child claesses implement this
     * @protected
     */
    protected abstract _execute(): Promise<void>;

    /**
     * Start schedule service
     */
    public override async start(): Promise<void> {
        this._inProcess = true;
        this._status = ServiceStatus.Progress;

        if (this._scheduler) {
            this._scheduler.cancel();
        }

        // Reset tick-level counters — runCount / failCount /
        // lastSuccessAt are documented as "since the service was last
        // started", so stop+start gives the operator a clean slate.
        this._inProcessScheduler = false;
        this._statusScheduler = ServiceStatus.None;
        this._lastRun = null;
        this._lastSuccessAt = null;
        this._lastDurationMs = null;
        this._runCount = 0;
        this._failCount = 0;
        this._skipCount = 0;

        try {
            this._scheduler = new CronScheduler(this._cron, async(fireDate: Date): Promise<void> => {
                await this._runTick(fireDate);
            });
        } catch (err) {
            // malformed cron: node-schedule silently never ran the job — fail visibly instead
            this._scheduler = null;
            this._status = ServiceStatus.Error;
            this._inProcess = false;
            throw err;
        }

        this._status = ServiceStatus.Success;
        this._inProcess = false;
    }

    /**
     * One scheduler tick. Scheduled ticks get the planned `fireDate` from
     * the CronScheduler; a manual `invoke()` has none.
     *
     * With a `ClusterJobCoordinator` and `_clusterExclusive`, the tick only
     * executes when this worker gets the job's cluster lock — otherwise it is
     * skipped (`getSkipCount()`). Without a coordinator it executes directly.
     * @param {Date} fireDate
     * @param {Function} onStart fires right before `_execute()` starts
     * @return {ClusterJobRunOutcome}
     * @protected
     */
    protected async _runTick(fireDate?: Date, onStart?: () => void): Promise<ClusterJobRunOutcome> {
        const coordinator = this._getClusterCoordinator();

        if (coordinator === null || !this._clusterExclusive) {
            onStart?.();
            const result = await this._executeTracked();

            return {outcome: 'ran', ok: result.ok};
        }

        const outcome = await coordinator.runExclusive(
            this.getServiceName(),
            () => this._executeTracked(),
            {
                ttlMs: this._clusterLockTtlMs,
                minHoldMs: this._effectiveMinHoldMs(fireDate),
                onStart: onStart
            }
        );

        if (outcome.outcome === 'skipped') {
            this._skipCount += 1;
            this.getLogger().debug(
                `Service '${this.getServiceName()}' tick skipped (${outcome.reason}) — runs on another worker`
            );
        }

        return outcome;
    }

    /**
     * Run the job now — used by the cluster-wide invoke. Honors the cluster
     * lock for exclusive jobs. Returns null when the job is not started on
     * this worker.
     * @param {Function} onStart fires when this worker actually starts executing
     * @return {ClusterJobRunOutcome|null}
     */
    public async runManually(onStart?: () => void): Promise<ClusterJobRunOutcome | null> {
        if (this._scheduler === null) {
            return null;
        }

        return this._runTick(undefined, onStart);
    }

    /**
     * Coordinator used for cluster exclusivity. Default: the singleton, or
     * null without a cluster. Override in tests to inject a coordinator.
     * @return {ClusterJobCoordinator|null}
     * @protected
     */
    protected _getClusterCoordinator(): ClusterJobCoordinator | null {
        return ClusterJobCoordinator.hasInstance() ? ClusterJobCoordinator.getInstance() : null;
    }

    /**
     * Min-hold time capped at half the cron period, so jobs running every few
     * seconds are not blocked by their own previous tick.
     * @param {Date} fireDate
     * @return {number}
     * @protected
     */
    protected _effectiveMinHoldMs(fireDate?: Date): number {
        const next = this.getNextRun();

        if (fireDate && next) {
            const periodMs = next.getTime() - fireDate.getTime();

            if (periodMs > 0) {
                return Math.min(this._clusterLockMinHoldMs, Math.floor(periodMs / 2));
            }
        }

        return this._clusterLockMinHoldMs;
    }

    /**
     * Execute `_execute()` with status / counter bookkeeping. Never throws.
     * @return {ClusterJobBodyResult}
     * @protected
     */
    protected async _executeTracked(): Promise<ClusterJobBodyResult> {
        const tickStart = Date.now();
        this._lastRun = new Date();
        this._inProcessScheduler = true;
        this._statusScheduler = ServiceStatus.Progress;
        this._runCount += 1;

        try {
            await this._execute();
            this._statusScheduler = ServiceStatus.Success;
            this._statusMsg = '';
            this._lastSuccessAt = new Date();

            return {ok: true};
        } catch (e: unknown) {
            this._statusScheduler = ServiceStatus.Error;
            this._failCount += 1;

            const msg = e instanceof Error ? e.message || 'Unknown error' : 'Unknown error';
            this._statusMsg = msg;

            this.getLogger().error(
                `Service '${this.getServiceName()}' scheduled run failed: ${msg}`,
                e
            );

            return {ok: false, error: msg};
        } finally {
            this._lastDurationMs = Date.now() - tickStart;
            this._inProcessScheduler = false;
        }
    }

    /**
     * Stop schedule service
     * @param {boolean} forced
     */
    public override async stop(forced: boolean = false): Promise<void> {
        if (this._scheduler) {
            this._scheduler.cancel();
            this._scheduler = null;
        }

        this._inProcess = false;
        this._status = forced ? ServiceStatus.None : this._status;
    }

    /**
     * Reloade the schedule service
     */
    public override async reload(): Promise<void> {
        await this.stop();
        await this.start();
    }

    /**
     * Change the cron for schedule and reload the schedule
     * @param {string} cronExpression
     */
    public async changeSchedule(cronExpression: string): Promise<void> {
        this._cron = cronExpression;
        await this.reload();
    }

    /**
     * Return the last run
     * @return {Date|null}
     */
    public getLastRun(): Date|null {
        return this._lastRun;
    }

    /**
     * Return when the last successful (non-throwing) run finished, or
     * null if no run has succeeded since the last `start()`.
     * @return {Date|null}
     */
    public getLastSuccessAt(): Date | null {
        return this._lastSuccessAt;
    }

    /**
     * Return the next planned run, or null when the scheduler is not
     * currently active (or the cron never matches again).
     * @return {Date|null}
     */
    public getNextRun(): Date | null {
        return this._scheduler?.nextInvocation() ?? null;
    }

    /**
     * Return the wall-clock duration of the most recent tick in ms,
     * or null if the service hasn't ticked since the last start.
     * @return {number|null}
     */
    public getLastDurationMs(): number | null {
        return this._lastDurationMs;
    }

    /**
     * Return the total number of ticks (success + failure) since the
     * service was last started.
     * @return {number}
     */
    public getRunCount(): number {
        return this._runCount;
    }

    /**
     * Return the subset of {@link getRunCount} whose `_execute()`
     * threw.
     * @return {number}
     */
    public getFailCount(): number {
        return this._failCount;
    }

    /**
     * Return the number of ticks skipped since the last start because the job
     * ran on another worker (cluster lock held) or the shared store failed.
     * @return {number}
     */
    public getSkipCount(): number {
        return this._skipCount;
    }

    /**
     * Does this job run at most once at a time cluster-wide?
     * @return {boolean}
     */
    public isClusterExclusive(): boolean {
        return this._clusterExclusive;
    }

    /**
     * Return the cron string
     * @return {string}
     */
    public getCron(): string {
        return this._cron;
    }

    /**
     * Build the cron
     * @param {string|number} minute
     * @param {string|number} hour
     * @param {string|number} day
     */
    public static buildCron({
        minute = '*',
        hour = '*',
        day = '*'
    }: {
        minute?: string | number;
        hour?: string | number;
        day?: string | number;
    }): string {
        return `${minute} ${hour} ${day} * *`;
    }

    /**
     * invoke the scheduler
     */
    public override async invoke(): Promise<void> {
        if (this._scheduler === null) {
            this.getLogger().error(
                `Service '${this.getServiceName()}' is not running — start the service before invoking`
            );
            return;
        }

        this.getLogger().info(`Job ${this.getServiceName()} invoked manually`);

        // fire and forget like node-schedule's `invoke()`; _runTick tracks its own errors
        this._runTick().catch((err: unknown) => {
            this.getLogger().error(`Job ${this.getServiceName()} manual run failed`, err);
        });
    }

}