export interface ClusterJob {
    getServiceName(): string;
    isClusterExclusive(): boolean;
    getCron(): string;
    getNextRun(): Date | null;
    getRunCount(): number;
    getSkipCount(): number;
    getFailCount(): number;
    isProcessScheduler(): boolean;
    runManually(onStart?: () => void): Promise<ClusterJobRunOutcome | null>;
}
export type ClusterJobWorkerInfo = {
    cron: string;
    exclusive: boolean;
    nextRun: string | null;
    runCount: number;
    skipCount: number;
    failCount: number;
    running: boolean;
};
export type ClusterJobInfo = {
    name: string;
    workers: Record<string, ClusterJobWorkerInfo>;
    state: ClusterJobState | null;
    locked: boolean;
    stale: boolean;
};
export type ClusterJobInvokeResult = {
    status: 'started';
    workerId: string;
} | {
    status: 'busy';
    runningOn: string | null;
} | {
    status: 'not-found';
};
export type ClusterJobBodyResult = {
    ok: boolean;
    error?: string;
};
export type ClusterJobRunOutcome = {
    outcome: 'ran';
    ok: boolean;
} | {
    outcome: 'skipped';
    reason: 'locked' | 'store-error';
};
export type ClusterJobState = {
    runningOn: string | null;
    runningSince: string | null;
    lastRunBy: string | null;
    lastRunAt: string | null;
    lastResult: 'success' | 'error' | null;
    lastError: string | null;
    lastDurationMs: number | null;
};
