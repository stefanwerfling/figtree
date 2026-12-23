import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {ClusterJobCoordinator} from '../../../src/Cluster/ClusterJobCoordinator.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';
import {RedisTestEnv, SKIP_REDIS, sleep, testNamespace} from '../../helpers/redis.js';

describe.skipIf(SKIP_REDIS)('ClusterJobCoordinator against a real Redis (two hosts)', () => {

    const env = new RedisTestEnv();
    let storeA: RedisSharedStore;
    let storeB: RedisSharedStore;
    let hostA: ClusterJobCoordinator;
    let hostB: ClusterJobCoordinator;

    beforeAll(async() => {
        const ns = testNamespace('cron');
        storeA = await env.store(ns);
        storeB = await env.store(ns);
        hostA = new ClusterJobCoordinator(storeA, {workerId: 'hostA:1', skewCheckIntervalMs: 0});
        hostB = new ClusterJobCoordinator(storeB, {workerId: 'hostB:1', skewCheckIntervalMs: 0});
    });

    afterAll(async() => {
        await hostA.stop();
        await hostB.stop();
        await env.teardown();
    });

    it('reports cluster scope and a small clock skew against Redis TIME', async() => {
        expect(hostA.getScope()).toBe('cluster');

        const skew = await hostA.checkClockSkew();

        expect(skew).not.toBeNull();
        expect(Math.abs(skew as number)).toBeLessThan(1000);
    });

    it('runs each of 10 concurrent ticks on exactly one host', async() => {
        let runs = 0;
        const body = async(): Promise<{ok: boolean;}> => {
            runs += 1;
            await sleep(20);
            return {ok: true};
        };

        const outcomes = await Promise.all(Array.from({length: 10}, (_, i) => (i % 2 === 0 ? hostA : hostB)
        .runExclusive('race', body, {ttlMs: 2000, minHoldMs: 0})));

        expect(runs).toBe(1);
        expect(outcomes.filter((o) => o.outcome === 'ran')).toHaveLength(1);
        expect(outcomes.filter((o) => o.outcome === 'skipped')).toHaveLength(9);
    });

    it('shares the job state across hosts', async() => {
        await hostA.runExclusive('state', async() => ({ok: false, error: 'nope'}), {ttlMs: 2000, minHoldMs: 0});

        expect(await hostB.getState('state')).toMatchObject({
            lastRunBy: 'hostA:1',
            lastResult: 'error',
            lastError: 'nope'
        });
    });

    it('renews the lock during a run longer than its TTL', async() => {
        const running = hostA.runExclusive('long', async() => {
            await sleep(700);
            return {ok: true};
        }, {ttlMs: 300, minHoldMs: 0});

        await sleep(500);
        const meanwhile = await hostB.runExclusive('long', async() => ({ok: true}), {ttlMs: 300, minHoldMs: 0});

        expect(meanwhile).toEqual({outcome: 'skipped', reason: 'locked'});
        expect(await running).toEqual({outcome: 'ran', ok: true});
    });

});