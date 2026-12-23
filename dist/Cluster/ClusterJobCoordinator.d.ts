import { SharedStore } from '../SharedStore/SharedStore.js';
import { ClusterJobBodyResult, ClusterJobRunOutcome, ClusterJobState } from './ClusterJob.js';
import { ClusterLease } from './ClusterLease.js';
export type ClusterJobCoordinatorOptions = {
    workerId?: string;
    skewWarnMs?: number;
    skewCheckIntervalMs?: number;
};
export type ClusterJobRunOptions = {
    ttlMs?: number;
    minHoldMs?: number;
};
export declare const CLUSTER_JOB_DEFAULT_TTL_MS = 60000;
export declare const CLUSTER_JOB_DEFAULT_MIN_HOLD_MS = 5000;
export declare class ClusterJobCoordinator {
    private static _instance;
    static initialize(store: SharedStore, options?: ClusterJobCoordinatorOptions): ClusterJobCoordinator;
    static getInstance(): ClusterJobCoordinator;
    static hasInstance(): boolean;
    static reset(): void;
    static lockKey(name: string): string;
    static stateKey(name: string): string;
    protected readonly _store: SharedStore;
    protected readonly _workerId: string;
    protected readonly _skewWarnMs: number;
    protected readonly _skewCheckIntervalMs: number;
    protected readonly _releaseTimers: Set<NodeJS.Timeout>;
    protected _skewTimer: NodeJS.Timeout | null;
    protected _lastSkewMs: number | null;
    protected _started: boolean;
    constructor(store: SharedStore, options?: ClusterJobCoordinatorOptions);
    getStore(): SharedStore;
    getWorkerId(): string;
    getScope(): 'cluster' | 'host' | 'custom';
    getLastSkewMs(): number | null;
    start(): Promise<void>;
    stop(): Promise<void>;
    checkClockSkew(): Promise<number | null>;
    runExclusive(name: string, body: () => Promise<ClusterJobBodyResult>, options?: ClusterJobRunOptions): Promise<ClusterJobRunOutcome>;
    getState(name: string): Promise<ClusterJobState | null>;
    isLocked(name: string): Promise<boolean>;
    protected _startRenew(name: string, lease: ClusterLease, ttlMs: number): NodeJS.Timeout;
    protected _releaseAfterMinHold(name: string, lease: ClusterLease, delayMs: number): void;
    protected _writeState(name: string, patch: Partial<ClusterJobState>): Promise<void>;
}
