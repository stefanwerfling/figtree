import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {RedisClient} from '../../../src/Db/RedisDb/RedisClient.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';
import {RedisTestEnv, SKIP_REDIS, connectTestClient, sleep, testNamespace, waitFor} from '../../helpers/redis.js';

describe.skipIf(SKIP_REDIS)('RedisSharedStore against a real Redis', () => {

    const env = new RedisTestEnv();
    let ns: string;
    let store: RedisSharedStore;

    beforeAll(async() => {
        ns = testNamespace('kv');
        store = await env.store(ns);
    });

    afterEach(async() => {
        await store.clear();
    });

    afterAll(async() => {
        await env.teardown();
    });

    describe('key/value', () => {

        it('round-trips JSON values', async() => {
            await store.set('obj', {a: 1, b: ['x']});
            await store.set('num', 42);
            await store.set('str', 'hello');

            expect(await store.get('obj')).toEqual({a: 1, b: ['x']});
            expect(await store.get('num')).toBe(42);
            expect(await store.get('str')).toBe('hello');
            expect(await store.get('missing')).toBeUndefined();
        });

        it('has / delete', async() => {
            await store.set('k', 1);
            expect(await store.has('k')).toBe(true);

            await store.delete('k');
            expect(await store.has('k')).toBe(false);
        });

        it('expires keys after ttlMs', async() => {
            await store.set('ttl', 'v', 150);
            expect(await store.has('ttl')).toBe(true);

            await sleep(250);
            expect(await store.has('ttl')).toBe(false);
        });

        it('keys(prefix) returns namespace-stripped keys', async() => {
            await store.set('user:1', 1);
            await store.set('user:2', 2);
            await store.set('order:1', 3);

            expect((await store.keys('user:')).sort()).toEqual(['user:1', 'user:2']);
            expect((await store.keys()).sort()).toEqual(['order:1', 'user:1', 'user:2']);
        });

        it('clear() removes only its own namespace', async() => {
            const foreign = await connectTestClient();
            const foreignNs = testNamespace('foreign');

            try {
                await foreign.set('keep', 'me', foreignNs);
                await store.set('gone', 1);

                await store.clear();

                expect(await store.has('gone')).toBe(false);
                expect(await foreign.get('keep', foreignNs)).toBe('me');
            } finally {
                await foreign.clearNamespace(foreignNs);
                await foreign.disconnect();
            }
        });

        it('clear() refuses to run without a namespace', async() => {
            const bare = new RedisSharedStore({} as RedisClient, '');

            await expect(bare.clear()).rejects.toThrow(/refusing to clear without a namespace/u);
        });

    });

    describe('atomic counters', () => {

        it('starts at 1 with a TTL of windowMs', async() => {
            const before = Date.now();
            const res = await store.increment('c', 1000);

            expect(res.count).toBe(1);
            expect(res.resetAt).toBeGreaterThanOrEqual(before + 900);
            expect(res.resetAt).toBeLessThanOrEqual(Date.now() + 1000);
            expect(await store.get('c')).toBe(1);
        });

        it('counts up without extending the window', async() => {
            const first = await store.increment('c', 1000);
            await sleep(100);
            const second = await store.increment('c', 1000);

            expect(second.count).toBe(2);
            // remaining TTL shrank → resetAt stays (within clock jitter) the same
            expect(Math.abs(second.resetAt - first.resetAt)).toBeLessThan(50);
        });

        it('restarts at 1 after the window expired', async() => {
            await store.increment('c', 150);
            await store.increment('c', 150);
            await sleep(250);

            expect((await store.increment('c', 150)).count).toBe(1);
        });

        it('gives a TTL to an existing counter key without one', async() => {
            await store.set('c', 5);

            const res = await store.increment('c', 150);
            expect(res.count).toBe(6);

            await sleep(250);
            expect(await store.has('c')).toBe(false);
        });

        it('decrement floors at 0 and keeps the TTL', async() => {
            await store.increment('c', 200);
            await store.increment('c', 200);

            await store.decrement('c');
            expect(await store.get('c')).toBe(1);

            await store.decrement('c');
            await store.decrement('c');
            expect(await store.get('c')).toBe(0);

            await sleep(300);
            expect(await store.has('c')).toBe(false);
        });

        it('decrement on a missing key does not create it', async() => {
            await store.decrement('nope');

            expect(await store.has('nope')).toBe(false);
        });

        it('loses no hits under concurrency from two connections', async() => {
            const other = await env.store(ns);

            const hits = Array.from({length: 50}, (_, i) => (i % 2 === 0 ? store : other).increment('race', 5000));
            const results = await Promise.all(hits);

            expect(await store.get('race')).toBe(50);
            expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual(Array.from({length: 50}, (_, i) => i + 1));
        });

    });

    describe('pub/sub across connections', () => {

        it('delivers to subscribers on another connection (and to the publisher itself)', async() => {
            const other = await env.store(ns);
            const gotOther: unknown[] = [];
            const gotSelf: unknown[] = [];

            await other.subscribe('evt', (m) => {
                gotOther.push(m);
            });
            await store.subscribe('evt', (m) => {
                gotSelf.push(m);
            });

            await store.publish('evt', {id: 1});

            await waitFor(() => gotOther.length === 1 && gotSelf.length === 1);
            expect(gotOther).toEqual([{id: 1}]);
            expect(gotSelf).toEqual([{id: 1}]);

            await other.unsubscribe('evt');
            await store.unsubscribe('evt');
        });

        it('supports multiple subscribers and removing a single one', async() => {
            const other = await env.store(ns);
            const a: unknown[] = [];
            const b: unknown[] = [];
            const cbA = (m: unknown): void => {
                a.push(m);
            };

            await other.subscribe('multi', cbA);
            await other.subscribe('multi', (m) => {
                b.push(m);
            });

            await store.publish('multi', 1);
            await waitFor(() => a.length === 1 && b.length === 1);

            await other.unsubscribe('multi', cbA);
            await store.publish('multi', 2);
            await waitFor(() => b.length === 2);

            expect(a).toEqual([1]);
            expect(b).toEqual([1, 2]);

            await other.unsubscribe('multi');
        });

        it('does not cross namespaces', async() => {
            const foreign = await env.store(testNamespace('foreign-ps'));
            const got: unknown[] = [];

            await foreign.subscribe('evt', (m) => {
                got.push(m);
            });

            await store.publish('evt', 'x');
            await sleep(150);

            expect(got).toEqual([]);

            await foreign.unsubscribe('evt');
        });

    });

});