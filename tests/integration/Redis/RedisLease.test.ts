import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {ClusterLeader} from '../../../src/Cluster/ClusterLeader.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';
import {RedisTestEnv, SKIP_REDIS, sleep, testNamespace, waitFor} from '../../helpers/redis.js';

describe.skipIf(SKIP_REDIS)('RedisLease / ClusterLeader against a real Redis', () => {

    const env = new RedisTestEnv();
    let hostA: RedisSharedStore;
    let hostB: RedisSharedStore;

    beforeAll(async() => {
        const ns = testNamespace('lease');
        hostA = await env.store(ns);
        hostB = await env.store(ns);
    });

    afterAll(async() => {
        await env.teardown();
    });

    describe('RedisLease', () => {

        it('only one of two contenders acquires the lease', async() => {
            const a = hostA.createLease('l1', {ttlMs: 2000});
            const b = hostB.createLease('l1', {ttlMs: 2000});

            const [okA, okB] = await Promise.all([a.acquire(), b.acquire()]);

            expect([okA, okB].filter(Boolean)).toHaveLength(1);
            expect(a.isHolder() !== b.isHolder()).toBe(true);

            await (a.isHolder() ? a : b).release();
        });

        it('holder can renew, non-holder cannot', async() => {
            const a = hostA.createLease('l2', {ttlMs: 2000});
            const b = hostB.createLease('l2', {ttlMs: 2000});

            expect(await a.acquire()).toBe(true);
            expect(await b.acquire()).toBe(false);

            expect(await a.renew()).toBe(true);
            expect(await b.renew()).toBe(false);

            await a.release();
        });

        it('release by the holder frees the lease for the other contender', async() => {
            const a = hostA.createLease('l3', {ttlMs: 2000});
            const b = hostB.createLease('l3', {ttlMs: 2000});

            await a.acquire();
            expect(await b.release()).toBe(false);
            expect(await b.acquire()).toBe(false);

            expect(await a.release()).toBe(true);
            expect(await b.acquire()).toBe(true);

            await b.release();
        });

        it('renew keeps the lease alive past its original TTL', async() => {
            const a = hostA.createLease('l4', {ttlMs: 300});
            const b = hostB.createLease('l4', {ttlMs: 300});

            await a.acquire();
            await sleep(200);
            expect(await a.renew()).toBe(true);
            await sleep(200);

            expect(await b.acquire()).toBe(false);

            await a.release();
        });

        it('expired lease is taken over; the old holder loses it on renew', async() => {
            const a = hostA.createLease('l5', {ttlMs: 150});
            const b = hostB.createLease('l5', {ttlMs: 2000});

            await a.acquire();
            await sleep(250);

            expect(await b.acquire()).toBe(true);
            expect(await a.renew()).toBe(false);
            expect(a.isHolder()).toBe(false);

            // a's stale release must not delete b's lease
            expect(await a.release()).toBe(false);
            expect(await hostA.createLease('l5').acquire()).toBe(false);

            await b.release();
        });

    });

    describe('ClusterLeader', () => {

        it('elects exactly one leader and fails over after stop()', async() => {
            const opts = {name: 'leader-test', ttlMs: 600, renewMs: 150, retryMs: 100};
            const leaderA = new ClusterLeader(hostA, opts);
            const leaderB = new ClusterLeader(hostB, opts);

            await leaderA.start();
            await leaderB.start();

            await waitFor(() => leaderA.isLeader() || leaderB.isLeader());
            await sleep(300);

            expect(leaderA.isLeader() !== leaderB.isLeader()).toBe(true);

            const [winner, loser] = leaderA.isLeader() ? [leaderA, leaderB] : [leaderB, leaderA];

            await winner.stop();
            await waitFor(() => loser.isLeader(), 3000);

            expect(winner.isLeader()).toBe(false);

            await loser.stop();
        });

    });

});