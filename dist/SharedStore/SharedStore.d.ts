import { ClusterLease, ClusterLeaseOptions } from '../Cluster/ClusterLease.js';
export type SharedStoreSubscriber<T = any> = (message: T) => void | Promise<void>;
export type SharedStoreCounter = {
    count: number;
    resetAt: number;
};
export declare abstract class SharedStore {
    abstract init(): Promise<void>;
    abstract get<T = any>(key: string): Promise<T | undefined>;
    abstract set<T = any>(key: string, value: T, ttlMs?: number): Promise<void>;
    abstract delete(key: string): Promise<void>;
    abstract has(key: string): Promise<boolean>;
    abstract clear(): Promise<void>;
    abstract keys(prefix?: string): Promise<string[]>;
    abstract increment(key: string, windowMs: number): Promise<SharedStoreCounter>;
    abstract decrement(key: string): Promise<void>;
    serverTime(): Promise<number | null>;
    abstract publish<T = any>(channel: string, message: T): Promise<void>;
    abstract subscribe<T = any>(channel: string, callback: SharedStoreSubscriber<T>): Promise<void>;
    abstract unsubscribe<T = any>(channel: string, callback?: SharedStoreSubscriber<T>): Promise<void>;
    abstract createLease(name: string, options?: ClusterLeaseOptions): ClusterLease;
}
