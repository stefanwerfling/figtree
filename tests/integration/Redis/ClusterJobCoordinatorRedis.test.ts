import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {ClusterJobCoordinator} from '../../../src/Cluster/ClusterJobCoordinator.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {ServiceJobAbstract} from '../../../src/Service/ServiceJobAbstract.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';
import {pollUntil} from '../../helpers/wait.js';
import {RedisTestEnv, SKIP_REDIS, sleep, testNamespace} from '../../helpers/redis.js';

class RemoteJob extends ServiceJobAbstract {

    public executions = 0;

    public constructor(private readonly _coord: ClusterJobCoordinator) {
        super('remote_job');
        this._cron = '0 0 1 1 *';
        this._clusterLockMinHoldMs = 0;
    }

    protected override _getClusterCoordinator(): ClusterJobCoordinator {
        return this._coord;
    }

    protected override async _execute(): Promise<void> {
        this.executions += 1;
    }

}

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

    it('invokes a job living only on host B from host A, and both see it in the cluster view', async() => {
        const registryA = new ClusterRegistry(storeA, {workerId: 'hostA:1', heartbeatMs: 60_000});
        const registryB = new ClusterRegistry(storeB, {workerId: 'hostB:1', heartbeatMs: 60_000});
        const coordA = new ClusterJobCoordinator(storeA, {
            workerId: 'hostA:1', registry: registryA, skewCheckIntervalMs: 0, invokeTimeoutMs: 1000
        });
        const coordB = new ClusterJobCoordinator(storeB, {
            workerId: 'hostB:1', registry: registryB, skewCheckIntervalMs: 0, invokeTimeoutMs: 1000
        });
        const job = new RemoteJob(coordB);

        coordA.setJobsProvider(() => []);
        coordB.setJobsProvider(() => [job]);
        registryA.register(coordA);
        registryB.register(coordB);

        await job.start();
        await coordA.start();
        await coordB.start();
        await registryA.start();
        await registryB.start();

        try {
            expect(await coordA.invoke('remote_job')).toEqual({status: 'started', workerId: 'hostB:1'});

            await pollUntil(async() => (await coordA.getState('remote_job'))?.lastResult === 'success');

            expect(job.executions).toBe(1);

            const view = (await coordA.getClusterJobs()).find((j) => j.name === 'remote_job');
            expect(Object.keys(view?.workers ?? {})).toEqual(['hostB:1']);
            expect(view?.state).toMatchObject({lastRunBy: 'hostB:1', lastResult: 'success'});

            expect(await coordA.invoke('missing_job', 300)).toEqual({status: 'not-found'});
        } finally {
            await job.stop(true);
            await registryA.stop();
            await registryB.stop();
            await coordA.stop();
            await coordB.stop();
        }
    });

});