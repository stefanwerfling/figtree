import { randomUUID } from 'crypto';
import { Logger } from '../Logger/Logger.js';
import { ClusterQueue } from './ClusterQueue.js';
export class MemoryClusterQueue extends ClusterQueue {
    _lanes = [[], []];
    _delayed = new Map();
    _dead = [];
    _consumers = [];
    _pending = 0;
    constructor(options = {}) {
        super(options);
    }
    async enqueue(payload, options = {}) {
        const message = {
            id: randomUUID(),
            payload: JSON.parse(JSON.stringify(payload ?? null)),
            attempt: 1,
            enqueuedAt: Date.now()
        };
        this._schedule(message, (options.priority ?? 0) > 0 ? 0 : 1, options.delayMs ?? 0);
        return message.id;
    }
    async consume(handler, options = {}) {
        const consumer = {
            handler: handler,
            concurrency: Math.max(1, options.concurrency ?? 1),
            running: 0,
            stopped: false,
            idle: new Set()
        };
        this._consumers.push(consumer);
        this._pump();
        return {
            stop: async () => {
                consumer.stopped = true;
                this._consumers.splice(this._consumers.indexOf(consumer), 1);
                if (consumer.running > 0) {
                    await new Promise((resolve) => {
                        consumer.idle.add(resolve);
                    });
                }
            }
        };
    }
    async stats() {
        return {
            ready: this._lanes[0].length + this._lanes[1].length,
            delayed: this._delayed.size,
            pending: this._pending,
            dead: this._dead.length
        };
    }
    async deadLetters(limit = 100) {
        return this._dead.slice(0, limit).map((d) => ({ ...d }));
    }
    async requeueDead(ids) {
        let count = 0;
        for (let i = this._dead.length - 1; i >= 0; i--) {
            const dead = this._dead[i];
            if (ids === undefined || ids.includes(dead.id)) {
                this._dead.splice(i, 1);
                this._schedule({ id: dead.id, payload: dead.payload, attempt: 1, enqueuedAt: dead.enqueuedAt }, 1, 0);
                count++;
            }
        }
        return count;
    }
    async purge() {
        for (const entry of this._delayed.values()) {
            clearTimeout(entry.timer);
        }
        this._delayed.clear();
        this._lanes[0].length = 0;
        this._lanes[1].length = 0;
        this._dead.length = 0;
    }
    async idle() {
        while (this._pending > 0 || this._delayed.size > 0 || (this._consumers.length > 0 && this._lanes.some((l) => l.length > 0))) {
            await new Promise((r) => {
                setTimeout(r, 5);
            });
        }
    }
    _schedule(message, lane, delayMs) {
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
        this._delayed.set(key, { message: message, lane: lane, timer: timer });
    }
    _pump() {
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
    _run(consumer, message) {
        consumer.running++;
        this._pending++;
        consumer.handler({ ...message }).then(() => undefined, (error) => {
            if (message.attempt >= this._options.maxAttempts) {
                this._dead.push({ ...message, error: this._errorText(error), failedAt: Date.now() });
                if (this._dead.length > this._options.maxDeadLetters) {
                    this._dead.shift();
                }
                Logger.getLogger().warn(`MemoryClusterQueue: message ${message.id} moved to the dead letters after ${message.attempt} attempts`);
                return;
            }
            this._schedule({ ...message, attempt: message.attempt + 1 }, 1, this._retryDelay(message.attempt));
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
//# sourceMappingURL=MemoryClusterQueue.js.map