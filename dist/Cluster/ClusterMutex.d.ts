import { SharedStore } from '../SharedStore/SharedStore.js';
export type ClusterMutexOptions = {
    ttlMs?: number;
    retryMs?: number;
    maxWaitMs?: number;
};
export declare class ClusterMutex {
    static readonly DEFAULT_TTL_MS = 30000;
    static readonly DEFAULT_RETRY_MS = 100;
    static runIfCluster<T>(name: string, fn: () => Promise<T>, options?: ClusterMutexOptions): Promise<T>;
    private readonly _store;
    private readonly _name;
    private readonly _ttlMs;
    private readonly _retryMs;
    private readonly _maxWaitMs;
    constructor(store: SharedStore, name: string, options?: ClusterMutexOptions);
    getName(): string;
    run<T>(fn: () => Promise<T>): Promise<T>;
}
