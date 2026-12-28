import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ClusterJobRunOutcome} from '../../../src/Cluster/ClusterJob.js';
import {ClusterLease} from '../../../src/Cluster/ClusterLease.js';
import {ClusterJobCoordinator} from '../../../src/Cluster/ClusterJobCoordinator.js';
import {Logger} from '../../../src/Logger/Logger.js';
import {ServiceJobAbstract} from '../../../src/Service/ServiceJobAbstract.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';
import {SharedStore} from '../../../src/SharedStore/SharedStore.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => {
    setTimeout(r, ms);
});

/**
 * Test job: coordinator is injected, body is configurable, tick is exposed.
 */
class TestJob extends ServiceJobAbstract {

    public executions = 0;

    public constructor(
        name: string,
        private readonly _coord: ClusterJobCoordinator | null,
        private readonly _body: () => Promise<void> = async() => undefined
    ) {
        super(name);
        this._clusterLockTtlMs = 1000;
        this._clusterLockMinHoldMs = 0;
    }

    public setExclusive(value: boolean): this {
        this._clusterExclusive = value;
        return this;
    }

    public setMinHold(ms: number): this {
        this._clusterLockMinHoldMs = ms;
        return this;
    }

    public tick(fireDate?: Date): Promise<ClusterJobRunOutcome> {
        return this._runTick(fireDate);
    }

    public minHoldFor(fireDate?: Date): number {
        return this._effectiveMinHoldMs(fireDate);
    }

    protected override _getClusterCoordinator(): ClusterJobCoordinator | null {
        return this._coord;
    }

    protected override async _execute(): Promise<void> {
        this.executions += 1;
        await this._body();
    }

}

describe('ClusterJobCoordinator + ServiceJobAbstract (IPC, single process)', () => {

    let store: IPCSharedStore;
    let hostA: ClusterJobCoordinator;
    let hostB: ClusterJobCoordinator;

    beforeEach(async() => {
        store = new IPCSharedStore();
        await store.init();
        hostA = new ClusterJobCoordinator(store, {workerId: 'hostA:1', skewCheckIntervalMs: 0});
        hostB = new ClusterJobCoordinator(store, {workerId: 'hostB:1', skewCheckIntervalMs: 0});
    });

    afterEach(async() => {
        await hostA.stop();
        await hostB.stop();
        await store.clear();
        vi.restoreAllMocks();
    });

    it('runs a tick only once when two workers fire it at the same time', async() => {
        const a = new TestJob('job', hostA, () => sleep(30));
        const b = new TestJob('job', hostB, () => sleep(30));

        await Promise.all([a.tick(new Date()), b.tick(new Date())]);

        expect(a.executions + b.executions).toBe(1);
        expect(a.getSkipCount() + b.getSkipCount()).toBe(1);
        expect(a.getRunCount() + b.getRunCount()).toBe(1);
    });

    it('prevents overlap: the next tick is skipped while a long run is still going', async() => {
        let release!: () => void;
        const a = new TestJob('job', hostA, () => new Promise<void>((r) => {
            release = r;
        }));
        const b = new TestJob('job', hostB);

        const running = a.tick(new Date());
        await sleep(10);

        await b.tick(new Date());
        expect(b.executions).toBe(0);
        expect(b.getSkipCount()).toBe(1);

        release();
        await running;

        await b.tick(new Date());
        expect(b.executions).toBe(1);
    });

    it('also prevents overlap on the same worker', async() => {
        let release!: () => void;
        const a = new TestJob('job', hostA, () => new Promise<void>((r) => {
            release = r;
        }));

        const first = a.tick(new Date());
        await sleep(10);
        await a.tick(new Date());

        expect(a.getSkipCount()).toBe(1);

        release();
        await first;
    });

    it('holds the lock for the min-hold time after a short run', async() => {
        const a = new TestJob('job', hostA).setMinHold(200);
        const b = new TestJob('job', hostB);

        await a.tick();
        await sleep(50);
        await b.tick();
        expect(b.executions).toBe(0);

        await sleep(250);
        await b.tick();
        expect(b.executions).toBe(1);
    });

    it('takes over after a crashed holder stops renewing (lease expiry)', async() => {
        // simulate a dead host: lease acquired, never renewed or released
        const dead = store.createLease(ClusterJobCoordinator.lockKey('job'), {ttlMs: 150});
        expect(await dead.acquire()).toBe(true);

        const b = new TestJob('job', hostB);

        await b.tick();
        expect(b.executions).toBe(0);

        await sleep(200);
        await b.tick();
        expect(b.executions).toBe(1);
    });

    it('runs on every worker when _clusterExclusive = false', async() => {
        const a = new TestJob('job', hostA, () => sleep(20)).setExclusive(false);
        const b = new TestJob('job', hostB, () => sleep(20)).setExclusive(false);

        await Promise.all([a.tick(new Date()), b.tick(new Date())]);

        expect(a.executions).toBe(1);
        expect(b.executions).toBe(1);
        expect(await hostA.isLocked('job')).toBe(false);
    });

    it('runs directly without a coordinator (no cluster)', async() => {
        const a = new TestJob('job', null);
        const b = new TestJob('job', null);

        await Promise.all([a.tick(new Date()), b.tick(new Date())]);

        expect(a.executions).toBe(1);
        expect(b.executions).toBe(1);
    });

    it('skips (never double-runs) when the shared store fails', async() => {
        const brokenLease = {
            acquire: async(): Promise<boolean> => {
                throw new Error('redis down');
            }
        } as unknown as ClusterLease;
        const broken = {createLease: () => brokenLease} as unknown as SharedStore;
        const coord = new ClusterJobCoordinator(broken, {workerId: 'x:1', skewCheckIntervalMs: 0});
        const warn = vi.spyOn(Logger.getLogger(), 'warn').mockImplementation(() => Logger.getLogger());

        const job = new TestJob('job', coord);
        await job.tick(new Date());

        expect(job.executions).toBe(0);
        expect(job.getSkipCount()).toBe(1);
        expect(warn).toHaveBeenCalled();
    });

    it('records the cluster-wide state of runs', async() => {
        let release!: () => void;
        const a = new TestJob('job', hostA, () => new Promise<void>((r) => {
            release = r;
        }));

        const running = a.tick(new Date());
        await sleep(10);

        const during = await hostB.getState('job');
        expect(during?.runningOn).toBe('hostA:1');
        expect(during?.runningSince).not.toBeNull();
        expect(await hostB.isLocked('job')).toBe(true);

        release();
        await running;

        const after = await hostB.getState('job');
        expect(after).toMatchObject({
            runningOn: null,
            runningSince: null,
            lastRunBy: 'hostA:1',
            lastResult: 'success',
            lastError: null
        });
        expect(after?.lastDurationMs).toBeGreaterThanOrEqual(0);
    });

    it('records failed runs with their error message', async() => {
        vi.spyOn(Logger.getLogger(), 'error').mockImplementation(() => Logger.getLogger());

        const job = new TestJob('failing', hostA, async() => {
            throw new Error('boom');
        });

        await job.tick(new Date());

        expect(job.getFailCount()).toBe(1);
        expect(await hostA.getState('failing')).toMatchObject({
            lastRunBy: 'hostA:1',
            lastResult: 'error',
            lastError: 'boom'
        });
    });

    it('caps min-hold at half the cron period', async() => {
        const job = new TestJob('job', hostA).setMinHold(5000);
        const fireDate = new Date('2026-01-01T00:00:00Z');

        vi.spyOn(job, 'getNextRun').mockReturnValue(new Date(fireDate.getTime() + 2000));
        expect(job.minHoldFor(fireDate)).toBe(1000);

        vi.spyOn(job, 'getNextRun').mockReturnValue(new Date(fireDate.getTime() + 60_000));
        expect(job.minHoldFor(fireDate)).toBe(5000);

        // manual invoke (no fireDate) → configured value
        expect(job.minHoldFor()).toBe(5000);
    });

    it('caps min-hold at half the lock TTL', async() => {
        // ttl 1000 → min-hold cap 500
        const a = new TestJob('job', hostA).setMinHold(10_000);
        const b = new TestJob('job', hostB);

        await a.tick();
        await sleep(600);
        await b.tick();

        expect(b.executions).toBe(1);
    });

});

describe('ClusterJobCoordinator clock skew + scope', () => {

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('reports host scope and no skew for IPC', async() => {
        const coord = new ClusterJobCoordinator(new IPCSharedStore(), {workerId: 'a:1', skewCheckIntervalMs: 0});

        expect(coord.getScope()).toBe('host');
        expect(await coord.checkClockSkew()).toBeNull();
    });

    it('warns when the store clock drifts beyond the threshold', async() => {
        const store = new IPCSharedStore();
        vi.spyOn(store, 'serverTime').mockImplementation(async() => Date.now() + 5000);
        const warn = vi.spyOn(Logger.getLogger(), 'warn').mockImplementation(() => Logger.getLogger());

        const coord = new ClusterJobCoordinator(store, {workerId: 'a:1', skewCheckIntervalMs: 0});
        const skew = await coord.checkClockSkew();

        expect(skew).toBeGreaterThan(4900);
        expect(coord.getLastSkewMs()).toBe(skew);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('local clock differs'));
    });

    it('stays quiet within the threshold', async() => {
        const store = new IPCSharedStore();
        vi.spyOn(store, 'serverTime').mockImplementation(async() => Date.now() + 500);
        const warn = vi.spyOn(Logger.getLogger(), 'warn').mockImplementation(() => Logger.getLogger());

        await new ClusterJobCoordinator(store, {workerId: 'a:1', skewCheckIntervalMs: 0}).checkClockSkew();

        expect(warn).not.toHaveBeenCalled();
    });

});