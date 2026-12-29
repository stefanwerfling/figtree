export type ClusterQueueMessage<T = unknown> = {
    id: string;
    payload: T;
    attempt: number;
    enqueuedAt: number;
};
export type ClusterQueueEnqueueOptions = {
    delayMs?: number;
    priority?: number;
};
export type ClusterQueueOptions = {
    maxAttempts?: number;
    retryDelayMs?: number;
    retryBackoff?: number;
    maxRetryDelayMs?: number;
    visibilityMs?: number;
    maxDeadLetters?: number;
};
export type ClusterQueueConsumeOptions = {
    concurrency?: number;
    name?: string;
    blockMs?: number;
};
export type ClusterQueueHandler<T = unknown> = (message: ClusterQueueMessage<T>) => Promise<void>;
export type ClusterQueueConsumer = {
    stop(): Promise<void>;
};
export type ClusterQueueStats = {
    ready: number;
    delayed: number;
    pending: number;
    dead: number;
};
export type ClusterQueueDeadLetter<T = unknown> = ClusterQueueMessage<T> & {
    error: string;
    failedAt: number;
};
export declare abstract class ClusterQueue {
    protected readonly _options: Required<ClusterQueueOptions>;
    protected constructor(options?: ClusterQueueOptions);
    abstract enqueue<T = unknown>(payload: T, options?: ClusterQueueEnqueueOptions): Promise<string>;
    abstract consume<T = unknown>(handler: ClusterQueueHandler<T>, options?: ClusterQueueConsumeOptions): Promise<ClusterQueueConsumer>;
    abstract stats(): Promise<ClusterQueueStats>;
    abstract deadLetters<T = unknown>(limit?: number): Promise<ClusterQueueDeadLetter<T>[]>;
    abstract requeueDead(ids?: string[]): Promise<number>;
    abstract purge(): Promise<void>;
    protected _retryDelay(attempt: number): number;
    protected _errorText(error: unknown): string;
}
