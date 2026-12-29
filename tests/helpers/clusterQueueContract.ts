import {expect, it} from 'vitest';
import {ClusterQueue, ClusterQueueMessage, ClusterQueueOptions} from '../../src/Cluster/ClusterQueue.js';
import {sleep, waitFor} from './redis.js';

/**
 * Options the contract creates its queues with (fast retries).
 */
export const CONTRACT_QUEUE_OPTIONS: ClusterQueueOptions = {maxAttempts: 3, retryDelayMs: 30, retryBackoff: 2, visibilityMs: 400};

/**
 * Shared behaviour of all `ClusterQueue` implementations. `create()` returns an empty queue (a new name per call).
 * @param {Function} create
 */
export const clusterQueueContract = (create: () => Promise<ClusterQueue>): void => {

    it('delivers every message exactly once across consumers, high lane first', async() => {
        const queue = await create();
        const seen: number[] = [];

        for (let i = 0; i < 20; i++) {
            // eslint-disable-next-line no-await-in-loop -- keep the enqueue order
            await queue.enqueue({n: i});
        }

        await queue.enqueue({n: 100}, {priority: 1});

        const handler = async(m: ClusterQueueMessage<{n: number;}>): Promise<void> => {
            seen.push(m.payload.n);
            await sleep(2);
        };
        const a = await queue.consume(handler, {concurrency: 2, blockMs: 50});
        const b = await queue.consume(handler, {concurrency: 3, blockMs: 50});

        await waitFor(() => seen.length >= 21, 5000);
        await sleep(100);
        await Promise.all([a.stop(), b.stop()]);

        expect(seen).toHaveLength(21);
        expect([...seen].sort((x, y) => x - y)).toEqual([...Array.from({length: 20}, (_, i) => i), 100]);
        expect(seen.indexOf(100)).toBeLessThan(5);
        expect(await queue.stats()).toEqual({ready: 0, delayed: 0, pending: 0, dead: 0});
    });

    it('delays messages', async() => {
        const queue = await create();
        const at: number[] = [];
        const t0 = Date.now();

        await queue.enqueue('later', {delayMs: 250});
        expect((await queue.stats()).delayed).toBe(1);

        const consumer = await queue.consume(async() => {
            at.push(Date.now() - t0);
        }, {blockMs: 30});

        await waitFor(() => at.length === 1, 3000);
        await consumer.stop();

        expect(at[0]).toBeGreaterThanOrEqual(240);
    });

    it('retries failed messages with backoff and counts attempts', async() => {
        const queue = await create();
        const attempts: number[] = [];

        const id = await queue.enqueue({job: 1});
        const consumer = await queue.consume(async(m) => {
            attempts.push(m.attempt);
            expect(m.id).toBe(id);

            if (m.attempt < 3) {
                throw new Error(`fail ${m.attempt}`);
            }
        }, {blockMs: 30});

        await waitFor(() => attempts.length === 3, 3000);
        await sleep(50);
        await consumer.stop();

        expect(attempts).toEqual([1, 2, 3]);
        expect((await queue.stats()).dead).toBe(0);
    });

    it('moves messages to the dead letters after maxAttempts and requeues them', async() => {
        const queue = await create();
        let fail = true;
        const done: string[] = [];

        const id = await queue.enqueue({job: 'poison'});
        const consumer = await queue.consume(async(m) => {
            if (fail) {
                throw new Error('always');
            }

            done.push(m.id);
        }, {blockMs: 30});

        const start = Date.now();

        // eslint-disable-next-line no-await-in-loop -- polling
        while ((await queue.stats()).dead === 0 && Date.now() - start < 3000) {
            // eslint-disable-next-line no-await-in-loop -- polling
            await sleep(20);
        }

        const [letter] = await queue.deadLetters();

        expect(letter).toMatchObject({id: id, payload: {job: 'poison'}, attempt: 3, error: 'always'});

        fail = false;
        expect(await queue.requeueDead(['other'])).toBe(0);
        expect(await queue.requeueDead()).toBe(1);
        await waitFor(() => done.length === 1, 3000);
        await consumer.stop();

        expect(done).toEqual([id]);
        expect((await queue.stats()).dead).toBe(0);
    });

    it('purges everything', async() => {
        const queue = await create();

        await queue.enqueue(1);
        await queue.enqueue(2, {delayMs: 10_000});
        await queue.purge();

        expect(await queue.stats()).toEqual({ready: 0, delayed: 0, pending: 0, dead: 0});
    });
};