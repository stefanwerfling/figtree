/**
 * Message handed to a `ClusterQueue` consumer.
 * @template T
 */
export type ClusterQueueMessage<T = unknown> = {
    /** Message id, stable across retries and redeliveries. */
    id: string;
    /** The enqueued payload (JSON-serializable). */
    payload: T;
    /** 1 on the first delivery; counts handler failures and redeliveries after a crashed consumer. */
    attempt: number;
    /** Enqueue time (epoch milliseconds). */
    enqueuedAt: number;
};

/**
 * Options for `ClusterQueue.enqueue()`.
 */
export type ClusterQueueEnqueueOptions = {
    /** Deliver not before this many milliseconds (Redis: measured with the Redis clock). Default 0. */
    delayMs?: number;
    /** `> 0` puts the message into the high-priority lane, read before the normal lane. Default 0. */
    priority?: number;
};

/**
 * Options of a queue (both implementations).
 */
export type ClusterQueueOptions = {
    /** Deliveries before a message goes to the dead letters. Default 5. */
    maxAttempts?: number;
    /** Delay before the first retry after a handler failure. Default 1000 ms. */
    retryDelayMs?: number;
    /** Factor per further retry. Default 2. */
    retryBackoff?: number;
    /** Upper bound of the retry delay. Default 60 s. */
    maxRetryDelayMs?: number;
    /**
     * A message whose consumer stopped renewing it for this long (crash, hang) is delivered again to another
     * consumer. Running handlers renew their messages every visibilityMs / 3. Default 30 s.
     */
    visibilityMs?: number;
    /** Dead letters kept (oldest dropped). Default 10_000. */
    maxDeadLetters?: number;
};

/**
 * Options for `ClusterQueue.consume()`.
 */
export type ClusterQueueConsumeOptions = {
    /** Handlers running at the same time in this consumer. Default 1. */
    concurrency?: number;
    /** Consumer name, unique per process. Default a random id. */
    name?: string;
    /** Redis: how long one blocking read waits; also bounds the latency of delayed messages. Default 500 ms. */
    blockMs?: number;
};

/**
 * Handler of a consumer: resolve = done (ack), throw = failed (retry with backoff, dead letter after maxAttempts).
 * @template T
 */
export type ClusterQueueHandler<T = unknown> = (message: ClusterQueueMessage<T>) => Promise<void>;

/**
 * Running consumer.
 */
export type ClusterQueueConsumer = {
    /** Stop reading, wait for the running handlers. */
    stop(): Promise<void>;
};

/**
 * Queue counters.
 */
export type ClusterQueueStats = {
    /** Waiting for a consumer. */
    ready: number;
    /** Scheduled for later (delay, retry). */
    delayed: number;
    /** Delivered, not yet acknowledged. */
    pending: number;
    /** Dead letters. */
    dead: number;
};

/**
 * Dead letter.
 * @template T
 */
export type ClusterQueueDeadLetter<T = unknown> = ClusterQueueMessage<T> & {
    /** Last error message. */
    error: string;
    /** Time it was moved to the dead letters (epoch milliseconds). */
    failedAt: number;
};

/**
 * Work queue with at-least-once delivery: every message is handled by one consumer of the cluster; a message whose
 * consumer died is delivered again after `visibilityMs`. Handlers must therefore be idempotent (or guard themselves,
 * e.g. with a `ClusterLease` per work item).
 *
 * Implementations: `MemoryClusterQueue` (one process, tests) and `RedisClusterQueue` (Redis Streams with a consumer
 * group — all workers and hosts on the same Redis).
 */
export abstract class ClusterQueue {

    /**
     * Resolved options.
     * @protected
     */
    protected readonly _options: Required<ClusterQueueOptions>;

    /**
     * Constructor
     * @param {ClusterQueueOptions} options
     */
    protected constructor(options: ClusterQueueOptions = {}) {
        this._options = {
            maxAttempts: options.maxAttempts ?? 5,
            retryDelayMs: options.retryDelayMs ?? 1000,
            retryBackoff: options.retryBackoff ?? 2,
            maxRetryDelayMs: options.maxRetryDelayMs ?? 60_000,
            visibilityMs: options.visibilityMs ?? 30_000,
            maxDeadLetters: options.maxDeadLetters ?? 10_000
        };
    }

    /**
     * Add a message.
     * @param {T} payload JSON-serializable
     * @param {ClusterQueueEnqueueOptions} options
     * @return {string} message id
     * @template T
     */
    public abstract enqueue<T = unknown>(payload: T, options?: ClusterQueueEnqueueOptions): Promise<string>;

    /**
     * Start a consumer.
     * @param {ClusterQueueHandler<T>} handler
     * @param {ClusterQueueConsumeOptions} options
     * @return {ClusterQueueConsumer}
     * @template T
     */
    public abstract consume<T = unknown>(handler: ClusterQueueHandler<T>, options?: ClusterQueueConsumeOptions): Promise<ClusterQueueConsumer>;

    /**
     * Counters.
     * @return {ClusterQueueStats}
     */
    public abstract stats(): Promise<ClusterQueueStats>;

    /**
     * Dead letters, oldest first.
     * @param {number} limit
     * @return {ClusterQueueDeadLetter<T>[]}
     * @template T
     */
    public abstract deadLetters<T = unknown>(limit?: number): Promise<ClusterQueueDeadLetter<T>[]>;

    /**
     * Put dead letters back into the queue (attempt starts again at 1).
     * @param {string[]} ids message ids, all when omitted
     * @return {number} requeued messages
     */
    public abstract requeueDead(ids?: string[]): Promise<number>;

    /**
     * Remove all messages, scheduled messages and dead letters.
     */
    public abstract purge(): Promise<void>;

    /**
     * Retry delay after the given failed attempt.
     * @param {number} attempt 1-based
     * @return {number}
     * @protected
     */
    protected _retryDelay(attempt: number): number {
        const {retryDelayMs, retryBackoff, maxRetryDelayMs} = this._options;

        return Math.min(maxRetryDelayMs, Math.round(retryDelayMs * (retryBackoff ** Math.max(0, attempt - 1))));
    }

    /**
     * Error text of a failed handler.
     * @param {unknown} error
     * @return {string}
     * @protected
     */
    protected _errorText(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

}