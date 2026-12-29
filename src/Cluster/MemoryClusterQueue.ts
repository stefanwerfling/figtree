import {randomUUID} from 'crypto';
import {Logger} from '../Logger/Logger.js';
import {
    ClusterQueue,
    ClusterQueueConsumeOptions,
    ClusterQueueConsumer,
    ClusterQueueDeadLetter,
    ClusterQueueEnqueueOptions,
    ClusterQueueHandler,
    ClusterQueueMessage,
    ClusterQueueOptions,
    ClusterQueueStats
} from './ClusterQueue.js';

/**
 * Registered consumer.
 */
type MemoryConsumer = {
    handler: ClusterQueueHandler<any>;
    concurrency: number;
    running: number;
    stopped: boolean;
    idle: Set<() => void>;
};

/**
 * In-process `ClusterQueue` — same semantics as `RedisClusterQueue` (lanes, delays, retries with backoff, dead
 * letters) for a single process and for tests. Messages are lost when the process ends.
 */
export class MemoryClusterQueue extends ClusterQueue {

    private readonly _lanes: [ClusterQueueMessage<any>[], ClusterQueueMessage<any>[]] = [[], []];
    private readonly _delayed = new Map<string, {message: ClusterQueueMessage<any>; lane: number; timer: NodeJS.Timeout;}>();
    private readonly _dead: ClusterQueueDeadLetter<any>[] = [];
    private readonly _consumers: MemoryConsumer[] = [];
    private _pending = 0;

    /**
     * Constructor
     * @param {ClusterQueueOptions} options
     */
    public constructor(options: ClusterQueueOptions = {}) {
        super(options);
    }

    public async enqueue<T = unknown>(payload: T, options: ClusterQueueEnqueueOptions = {}): Promise<string> {
        const message: ClusterQueueMessage<T> = {
            id: randomUUID(),
            payload: JSON.parse(JSON.stringify(payload ?? null)) as T,
            attempt: 1,
            enqueuedAt: Date.now()
        };

        this._schedule(message, (options.priority ?? 0) > 0 ? 0 : 1, options.delayMs ?? 0);

        return message.id;
    }

    public async consume<T = unknown>(handler: ClusterQueueHandler<T>, options: ClusterQueueConsumeOptions = {}): Promise<ClusterQueueConsumer> {
        const consumer: MemoryConsumer = {
            handler: handler as ClusterQueueHandler<any>,
            concurrency: Math.max(1, options.concurrency ?? 1),
            running: 0,
            stopped: false,
            idle: new Set()
        };

        this._consumers.push(consumer);
        this._pump();

        return {
            stop: async(): Promise<void> => {
                consumer.stopped = true;
                this._consumers.splice(this._consumers.indexOf(consumer), 1);

                if (consumer.running > 0) {
                    await new Promise<void>((resolve) => {
                        consumer.idle.add(resolve);
                    });
                }
            }
        };
    }

    public async stats(): Promise<ClusterQueueStats> {
        return {
            ready: this._lanes[0].length + this._lanes[1].length,
            delayed: this._delayed.size,
            pending: this._pending,
            dead: this._dead.length
        };
    }

    public async deadLetters<T = unknown>(limit: number = 100): Promise<ClusterQueueDeadLetter<T>[]> {
        return this._dead.slice(0, limit).map((d) => ({...d}) as ClusterQueueDeadLetter<T>);
    }

    public async requeueDead(ids?: string[]): Promise<number> {
        let count = 0;

        for (let i = this._dead.length - 1; i >= 0; i--) {
            const dead = this._dead[i];

            if (ids === undefined || ids.includes(dead.id)) {
                this._dead.splice(i, 1);
                this._schedule({id: dead.id, payload: dead.payload, attempt: 1, enqueuedAt: dead.enqueuedAt}, 1, 0);
                count++;
            }
        }

        return count;
    }

    public async purge(): Promise<void> {
        for (const entry of this._delayed.values()) {
            clearTimeout(entry.timer);
        }

        this._delayed.clear();
        this._lanes[0].length = 0;
        this._lanes[1].length = 0;
        this._dead.length = 0;
    }

    /**
     * Resolves when no message is ready, delayed or running (tests).
     */
    public async idle(): Promise<void> {
        while (this._pending > 0 || this._delayed.size > 0 || (this._consumers.length > 0 && this._lanes.some((l) => l.length > 0))) {
            // eslint-disable-next-line no-await-in-loop -- polling until drained
            await new Promise((r) => {
                setTimeout(r, 5);
            });
        }
    }

    /**
     * Put a message into a lane, now or later.
     * @param {ClusterQueueMessage} message
     * @param {number} lane 0 high, 1 normal
     * @param {number} delayMs
     * @private
     */
    private _schedule(message: ClusterQueueMessage<any>, lane: number, delayMs: number): void {
        if (delayMs <= 0) {
            this._lanes[lane].push(message);
            this._pump();
            return;
        }

        const key = `${message.id}:${message.attempt}`;
        const timer = setTimeout(() => {
            this._delayed.delete(key);
            this._lanes[lane].push(message);
            this._pump();
        }, delayMs);

        timer.unref();
        this._delayed.set(key, {message: message, lane: lane, timer: timer});
    }

    /**
     * Hand ready messages to free consumers.
     * @private
     */
    private _pump(): void {
        for (const consumer of this._consumers) {
            while (!consumer.stopped && consumer.running < consumer.concurrency) {
                const message = this._lanes[0].shift() ?? this._lanes[1].shift();

                if (message === undefined) {
                    return;
                }

                this._run(consumer, message);
            }
        }
    }

    /**
     * Run a handler, then ack / retry / dead-letter.
     * @param {MemoryConsumer} consumer
     * @param {ClusterQueueMessage} message
     * @private
     */
    private _run(consumer: MemoryConsumer, message: ClusterQueueMessage<any>): void {
        consumer.running++;
        this._pending++;

        consumer.handler({...message}).then(() => undefined, (error: unknown) => {
            if (message.attempt >= this._options.maxAttempts) {
                this._dead.push({...message, error: this._errorText(error), failedAt: Date.now()});

                if (this._dead.length > this._options.maxDeadLetters) {
                    this._dead.shift();
                }

                Logger.getLogger().warn(`MemoryClusterQueue: message ${message.id} moved to the dead letters after ${message.attempt} attempts`);
                return;
            }

            this._schedule({...message, attempt: message.attempt + 1}, 1, this._retryDelay(message.attempt));
        }).finally(() => {
            consumer.running--;
            this._pending--;

            if (consumer.running === 0) {
                for (const resolve of consumer.idle) {
                    resolve();
                }

                consumer.idle.clear();
            }

            this._pump();
        });
    }

}