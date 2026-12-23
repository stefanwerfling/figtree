/**
 * Minimal view of a scheduled job as seen by `ClusterJobCoordinator`.
 * Implemented by `ServiceJobAbstract` — kept as an interface so the cluster
 * layer does not depend on the service layer.
 */
export interface ClusterJob {

    /**
     * Unique job name — identical on every worker/host running the job.
     * @return {string}
     */
    getServiceName(): string;

    /**
     * Should the job run at most once at a time cluster-wide?
     * @return {boolean}
     */
    isClusterExclusive(): boolean;

    /**
     * Cron expression.
     * @return {string}
     */
    getCron(): string;

    /**
     * Next planned run, or null when the scheduler is inactive.
     * @return {Date|null}
     */
    getNextRun(): Date | null;

    /**
     * Ticks executed on this worker since the last start.
     * @return {number}
     */
    getRunCount(): number;

    /**
     * Ticks skipped on this worker since the last start.
     * @return {number}
     */
    getSkipCount(): number;

    /**
     * Failed ticks on this worker since the last start.
     * @return {number}
     */
    getFailCount(): number;

    /**
     * Is the job currently executing on this worker?
     * @return {boolean}
     */
    isProcessScheduler(): boolean;

    /**
     * Run the job now (manual invoke), honoring the cluster lock for
     * exclusive jobs. Resolves when the run has finished or was skipped;
     * `onStart` fires as soon as this worker actually starts executing.
     * @param {Function} onStart
     * @return {ClusterJobRunOutcome}
     */
    runManually(onStart?: () => void): Promise<ClusterJobRunOutcome | null>;

}

/**
 * Per-worker view of a job, published under the `cron-jobs` registry
 * namespace by every worker that has the job.
 */
export type ClusterJobWorkerInfo = {
    cron: string;
    exclusive: boolean;
    nextRun: string | null;
    runCount: number;
    skipCount: number;
    failCount: number;
    /** Executing on this worker right now. */
    running: boolean;
};

/**
 * Cluster-wide view of one job (`ClusterJobCoordinator.getClusterJobs()`).
 */
export type ClusterJobInfo = {
    name: string;
    /** workerId → per-worker info, for every worker that has the job. */
    workers: Record<string, ClusterJobWorkerInfo>;
    /** Shared state, or null if the job never ran exclusively. */
    state: ClusterJobState | null;
    /** Cluster lock currently held (running, or within min-hold). */
    locked: boolean;
    /** `state.runningOn` is set but the lock is gone — the holder died mid-run. */
    stale: boolean;
};

/**
 * Result of a cluster-wide manual invoke (`ClusterJobCoordinator.invoke()`).
 * - `started`   — `workerId` started the run.
 * - `busy`      — the job is already running (`runningOn`, if known).
 * - `not-found` — no worker with this job answered.
 */
export type ClusterJobInvokeResult =
    | {status: 'started'; workerId: string;}
    | {status: 'busy'; runningOn: string | null;}
    | {status: 'not-found';};

/**
 * Result of the job body passed to `ClusterJobCoordinator.runExclusive()`.
 */
export type ClusterJobBodyResult = {
    ok: boolean;
    error?: string;
};

/**
 * Outcome of `ClusterJobCoordinator.runExclusive()`.
 * - `ran`      — this worker held the lock and executed the body.
 * - `skipped`  — another worker holds the lock (`locked`), or the shared store
 *                failed (`store-error`) — skipping is preferred over a
 *                possible double execution.
 */
export type ClusterJobRunOutcome =
    | {outcome: 'ran'; ok: boolean;}
    | {outcome: 'skipped'; reason: 'locked' | 'store-error';};

/**
 * Cluster-wide state of a job, stored under `cron:state:<name>`.
 */
export type ClusterJobState = {
    /** Worker currently executing the job, or null. */
    runningOn: string | null;
    /** ISO date the current run started, or null. */
    runningSince: string | null;
    /** Worker that executed the last finished run. */
    lastRunBy: string | null;
    /** ISO date the last run finished. */
    lastRunAt: string | null;
    /** Result of the last finished run. */
    lastResult: 'success' | 'error' | null;
    /** Error message of the last failed run. */
    lastError: string | null;
    /** Duration of the last finished run in ms. */
    lastDurationMs: number | null;
};