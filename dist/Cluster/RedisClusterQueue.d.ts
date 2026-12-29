import { RedisClient } from '../Db/RedisDb/RedisClient.js';
import { ClusterQueue, ClusterQueueConsumeOptions, ClusterQueueConsumer, ClusterQueueDeadLetter, ClusterQueueEnqueueOptions, ClusterQueueHandler, ClusterQueueOptions, ClusterQueueStats } from './ClusterQueue.js';
export type RedisClusterQueueOptions = ClusterQueueOptions & {
    namespace?: string;
    group?: string;
};
export declare class RedisClusterQueue extends ClusterQueue {
    private readonly _client;
    private readonly _name;
    private readonly _group;
    private readonly _keys;
    private _groupsReady;
    constructor(client: RedisClient, name: string, options?: RedisClusterQueueOptions);
    getName(): string;
    enqueue<T = unknown>(payload: T, options?: ClusterQueueEnqueueOptions): Promise<string>;
    consume<T = unknown>(handler: ClusterQueueHandler<T>, options?: ClusterQueueConsumeOptions): Promise<ClusterQueueConsumer>;
    stats(): Promise<ClusterQueueStats>;
    deadLetters<T = unknown>(limit?: number): Promise<ClusterQueueDeadLetter<T>[]>;
    requeueDead(ids?: string[]): Promise<number>;
    purge(): Promise<void>;
    private _redis;
    private _ensureGroups;
    private _reclaim;
    private _ack;
    private _settle;
    private _removeConsumer;
    private _parse;
}
