import { ClusterQueue, ClusterQueueConsumeOptions, ClusterQueueConsumer, ClusterQueueDeadLetter, ClusterQueueEnqueueOptions, ClusterQueueHandler, ClusterQueueOptions, ClusterQueueStats } from './ClusterQueue.js';
export declare class MemoryClusterQueue extends ClusterQueue {
    private readonly _lanes;
    private readonly _delayed;
    private readonly _dead;
    private readonly _consumers;
    private _pending;
    constructor(options?: ClusterQueueOptions);
    enqueue<T = unknown>(payload: T, options?: ClusterQueueEnqueueOptions): Promise<string>;
    consume<T = unknown>(handler: ClusterQueueHandler<T>, options?: ClusterQueueConsumeOptions): Promise<ClusterQueueConsumer>;
    stats(): Promise<ClusterQueueStats>;
    deadLetters<T = unknown>(limit?: number): Promise<ClusterQueueDeadLetter<T>[]>;
    requeueDead(ids?: string[]): Promise<number>;
    purge(): Promise<void>;
    idle(): Promise<void>;
    private _schedule;
    private _pump;
    private _run;
}
