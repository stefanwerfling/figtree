export interface ClusterJob {
    getServiceName(): string;
    isClusterExclusive(): boolean;
}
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
