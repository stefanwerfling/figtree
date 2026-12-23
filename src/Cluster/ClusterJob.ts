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

}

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