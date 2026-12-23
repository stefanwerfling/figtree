/* eslint-disable max-classes-per-file -- test fixtures */
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {ClusterJobCoordinator} from '../../../src/Cluster/ClusterJobCoordinator.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {ServiceJobAbstract} from '../../../src/Service/ServiceJobAbstract.js';
import {ServiceManager} from '../../../src/Service/ServiceManager.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => {
    setTimeout(r, ms);
});

/** Far-future cron — the scheduler is active but never fires on its own. */
const NEVER = '0 0 1 1 *';

class TestJob extends ServiceJobAbstract {

    public executions = 0;

    public constructor(
        name: string,
        private readonly _coord: ClusterJobCoordinator,
        private readonly _body: () => Promise<void> = async() => undefined,
        exclusive: boolean = true
    ) {
        super(name);
        this._cron = NEVER;
        this._clusterExclusive = exclusive;
        this._clusterLockTtlMs = 2000;
        this._clusterLockMinHoldMs = 0;
    }

    public tick(): Promise<unknown> {
        return this._runTick(new Date());
    }

    protected override _getClusterCoordinator(): ClusterJobCoordinator {
        return this._coord;
    }

    protected override async _execute(): Promise<void> {
        this.executions += 1;
        await this._body();
    }

}

/**
 * One simulated host: registry + coordinator + its jobs, all on a shared store.
 */
class Host {

    public readonly registry: ClusterRegistry;
    public readonly coordinator: ClusterJobCoordinator;
    public readonly jobs: TestJob[] = [];

    public constructor(store: IPCSharedStore, public readonly id: string) {
        this.registry = new ClusterRegistry(store, {workerId: id, heartbeatMs: 60_000});
        this.coordinator = new ClusterJobCoordinator(store, {
            workerId: id,
            registry: this.registry,
            skewCheckIntervalMs: 0,
            invokeTimeoutMs: 300
        });
        this.coordinator.setJobsProvider(() => this.jobs);
        this.registry.register(this.coordinator);
    }

    public async addJob(job: TestJob): Promise<TestJob> {
        this.jobs.push(job);
        await job.start();
        return job;
    }

    public async up(): Promise<void> {
        await this.coordinator.start();
        await this.registry.start();
    }

    public async down(): Promise<void> {
        await Promise.all(this.jobs.map((j) => j.stop(true)));
        await this.registry.stop();
        await this.coordinator.stop();
    }

}

describe('ClusterJobCoordinator — cluster-wide view and invoke (IPC)', () => {

    let store: IPCSharedStore;
    let hostA: Host;
    let hostB: Host;

    beforeEach(async() => {
        store = new IPCSharedStore();
        await store.init();
        hostA = new Host(store, 'hostA:1');
        hostB = new Host(store, 'hostB:1');
    });

    afterEach(async() => {
        await hostA.down();
        await hostB.down();
        await store.clear();
        ClusterJobCoordinator.reset();
    });

    describe('getClusterJobs()', () => {

        it('lists every job with the workers that have it, plus state and lock', async() => {
            const a = await hostA.addJob(new TestJob('report', hostA.coordinator));
            await hostB.addJob(new TestJob('report', hostB.coordinator));
            await hostB.addJob(new TestJob('only-b', hostB.coordinator, async() => undefined, false));
            await hostA.up();
            await hostB.up();

            await a.tick();

            const jobs = await hostA.coordinator.getClusterJobs();

            expect(jobs.map((j) => j.name)).toEqual(['only-b', 'report']);

            const report = jobs.find((j) => j.name === 'report')!;
            expect(Object.keys(report.workers).sort()).toEqual(['hostA:1', 'hostB:1']);
            expect(report.workers['hostA:1']).toMatchObject({cron: NEVER, exclusive: true, runCount: 1, skipCount: 0});
            expect(report.workers['hostA:1'].nextRun).not.toBeNull();
            expect(report.state).toMatchObject({lastRunBy: 'hostA:1', lastResult: 'success'});
            expect(report.locked).toBe(false);
            expect(report.stale).toBe(false);

            const onlyB = jobs.find((j) => j.name === 'only-b')!;
            expect(Object.keys(onlyB.workers)).toEqual(['hostB:1']);
            expect(onlyB.workers['hostB:1'].exclusive).toBe(false);
            expect(onlyB.state).toBeNull();
        });

        it('shows a running job as locked with runningOn', async() => {
            let release!: () => void;
            const b = await hostB.addJob(new TestJob('long', hostB.coordinator, () => new Promise<void>((r) => {
                release = r;
            })));
            await hostA.up();
            await hostB.up();

            const running = b.tick();
            await sleep(20);

            // lock + state are live cluster-wide ...
            const seenByA = (await hostA.coordinator.getClusterJobs()).find((j) => j.name === 'long')!;
            expect(seenByA.locked).toBe(true);
            expect(seenByA.state?.runningOn).toBe('hostB:1');

            // ... per-worker counters of OTHER hosts lag until their next heartbeat,
            expect(seenByA.workers['hostB:1'].running).toBe(false);

            // ... while a worker's own entry is always live
            const seenByB = (await hostB.coordinator.getClusterJobs()).find((j) => j.name === 'long')!;
            expect(seenByB.workers['hostB:1'].running).toBe(true);

            release();
            await running;
        });

        it('flags a stale run (holder died mid-run, lock expired)', async() => {
            await hostA.addJob(new TestJob('crashy', hostA.coordinator));
            await hostA.up();

            await store.set(ClusterJobCoordinator.stateKey('crashy'), {
                runningOn: 'hostX:9',
                runningSince: new Date().toISOString(),
                lastRunBy: null,
                lastRunAt: null,
                lastResult: null,
                lastError: null,
                lastDurationMs: null
            });

            const job = (await hostA.coordinator.getClusterJobs()).find((j) => j.name === 'crashy')!;
            expect(job.locked).toBe(false);
            expect(job.stale).toBe(true);
        });

        it('falls back to the local view without a registry', async() => {
            const coord = new ClusterJobCoordinator(store, {workerId: 'solo:1', skewCheckIntervalMs: 0});
            const job = new TestJob('solo-job', coord);
            coord.setJobsProvider(() => [job]);

            const jobs = await coord.getClusterJobs();

            expect(jobs).toHaveLength(1);
            expect(Object.keys(jobs[0].workers)).toEqual(['solo:1']);
        });

    });

    describe('invoke()', () => {

        it('runs a job that only exists on another host, exactly once', async() => {
            const b = await hostB.addJob(new TestJob('remote', hostB.coordinator));
            await hostA.up();
            await hostB.up();

            const result = await hostA.coordinator.invoke('remote');

            expect(result).toEqual({status: 'started', workerId: 'hostB:1'});
            await sleep(20);
            expect(b.executions).toBe(1);
        });

        it('runs an exclusive job on exactly one of several holders', async() => {
            const a = await hostA.addJob(new TestJob('shared', hostA.coordinator, () => sleep(30)));
            const b = await hostB.addJob(new TestJob('shared', hostB.coordinator, () => sleep(30)));
            await hostA.up();
            await hostB.up();

            const result = await hostA.coordinator.invoke('shared');
            await sleep(80);

            expect(result.status).toBe('started');
            expect(a.executions + b.executions).toBe(1);
        });

        it('starts a non-exclusive job on every holder', async() => {
            const a = await hostA.addJob(new TestJob('everywhere', hostA.coordinator, async() => undefined, false));
            const b = await hostB.addJob(new TestJob('everywhere', hostB.coordinator, async() => undefined, false));
            await hostA.up();
            await hostB.up();

            expect((await hostA.coordinator.invoke('everywhere')).status).toBe('started');
            await sleep(30);

            expect(a.executions).toBe(1);
            expect(b.executions).toBe(1);
        });

        it('reports busy (with runningOn) without waiting for the timeout', async() => {
            let release!: () => void;
            const b = await hostB.addJob(new TestJob('busy', hostB.coordinator, () => new Promise<void>((r) => {
                release = r;
            })));
            await hostA.up();
            await hostB.up();

            const running = b.tick();
            await sleep(20);

            const t0 = Date.now();
            const result = await hostA.coordinator.invoke('busy', 2000);

            expect(result).toEqual({status: 'busy', runningOn: 'hostB:1'});
            expect(Date.now() - t0).toBeLessThan(1000);
            expect(b.executions).toBe(1);

            release();
            await running;
        });

        it('reports not-found when no worker has the job', async() => {
            await hostA.up();

            expect(await hostA.coordinator.invoke('ghost', 100)).toEqual({status: 'not-found'});
        });

        it('treats a stopped job as not available', async() => {
            const b = await hostB.addJob(new TestJob('stopped', hostB.coordinator));
            await hostB.up();
            await hostA.up();
            await b.stop(true);

            expect(await hostA.coordinator.invoke('stopped', 300)).toEqual({status: 'not-found'});
            expect(b.executions).toBe(0);
        });

    });

    describe('ServiceManager.invokeService()', () => {

        it('invokes a job that is not registered locally via the cluster', async() => {
            const b = await hostB.addJob(new TestJob('cron-only', hostB.coordinator));
            await hostB.up();

            ClusterJobCoordinator.initialize(store, {
                workerId: 'http:1',
                registry: hostB.registry,
                skewCheckIntervalMs: 0,
                invokeTimeoutMs: 300
            });
            await ClusterJobCoordinator.getInstance().start();

            const httpWorker = new ServiceManager({autoStartMonitor: false});
            const result = await httpWorker.invokeService('cron-only');

            expect(result).toEqual({ranOn: 'hostB:1'});
            await sleep(20);
            expect(b.executions).toBe(1);

            await ClusterJobCoordinator.getInstance().stop();
        });

        it('throws "already running on" and "not found" from the cluster path', async() => {
            let release!: () => void;
            const b = await hostB.addJob(new TestJob('busy-job', hostB.coordinator, () => new Promise<void>((r) => {
                release = r;
            })));
            await hostB.up();

            ClusterJobCoordinator.initialize(store, {
                workerId: 'http:1',
                registry: hostB.registry,
                skewCheckIntervalMs: 0,
                invokeTimeoutMs: 200
            });
            await ClusterJobCoordinator.getInstance().start();

            const running = b.tick();
            await sleep(20);

            const httpWorker = new ServiceManager({autoStartMonitor: false});

            await expect(httpWorker.invokeService('busy-job')).rejects.toThrow('already running on hostB:1');
            await expect(httpWorker.invokeService('nope')).rejects.toThrow('Service not found: nope');

            release();
            await running;
            await ClusterJobCoordinator.getInstance().stop();
        });

    });

});