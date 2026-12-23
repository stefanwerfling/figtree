import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {BackendCluster} from '../../../src/Application/BackendCluster.js';
import {ClusterEvents} from '../../../src/Cluster/ClusterEvents.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {ClusterRpc} from '../../../src/Cluster/ClusterRpc.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const setupCluster = async(): Promise<void> => {
    const store = new IPCSharedStore();
    await store.init();
    ClusterRegistry.initialize(store);
    await ClusterEvents.start();
};

/**
 * Plays the remote worker that answers rpc:<name> (the test process has only one worker)
 */
const remoteWorker = async(name: string, answer: (args: any) => unknown): Promise<void> => {
    await ClusterEvents.on(`rpc:${name}`, async(message: any) => {
        try {
            await ClusterEvents.emit(ClusterRpc.REPLY, {id: message.id, to: message.from, ok: true, result: await answer(message.args)});
        } catch (e) {
            await ClusterEvents.emit(ClusterRpc.REPLY, {id: message.id, to: message.from, ok: false, error: (e as Error).message});
        }
    });
};

describe('ClusterRpc', () => {

    const role = process.env.WORKER_ROLE;

    beforeEach(() => {
        delete process.env.WORKER_ROLE;
    });

    afterEach(() => {
        ClusterRpc.reset();
        ClusterEvents.reset();
        (ClusterRegistry as any)._instance = null;
        vi.restoreAllMocks();

        if (role === undefined) {
            delete process.env.WORKER_ROLE;
        } else {
            process.env.WORKER_ROLE = role;
        }
    });

    it('runs the handler directly without a cluster, whatever the roles', async() => {
        await ClusterRpc.expose('sum', async(args: any) => args.a + args.b, {roles: ['jobs']});

        expect(await ClusterRpc.call('sum', {a: 2, b: 3})).toBe(5);
    });

    it('rejects an unknown call without a cluster', async() => {
        await expect(ClusterRpc.call('missing')).rejects.toThrow(/no handler missing/u);
    });

    it('runs directly on a worker of the role, without a message', async() => {
        process.env.WORKER_ROLE = 'jobs';
        await setupCluster();

        const emit = vi.spyOn(ClusterEvents, 'emit');

        await ClusterRpc.expose('local', async() => 'here', {roles: ['jobs']});

        expect(await ClusterRpc.call('local')).toBe('here');
        expect(emit).not.toHaveBeenCalled();
    });

    it('sends the call to the role when this worker does not have it', async() => {
        process.env.WORKER_ROLE = 'http';
        await setupCluster();

        const local = vi.fn(async() => 'wrong worker');

        await ClusterRpc.expose('gc', local, {roles: ['jobs']});
        await remoteWorker('gc', (args) => ({ran: 'jobs', dry: args.dry}));

        expect(await ClusterRpc.call('gc', {dry: true})).toEqual({ran: 'jobs', dry: true});
        expect(local).not.toHaveBeenCalled();
    });

    it('passes the error of the answering worker on', async() => {
        process.env.WORKER_ROLE = 'http';
        await setupCluster();
        await remoteWorker('fail', () => {
            throw new Error('disk full');
        });

        await expect(ClusterRpc.call('fail')).rejects.toThrow('disk full');
    });

    it('rejects after the timeout when nobody answers', async() => {
        process.env.WORKER_ROLE = 'http';
        await setupCluster();

        await expect(ClusterRpc.call('nobody', {}, 30)).rejects.toThrow(/no answer within 30 ms/u);
    });

    it('a worker of the role answers calls of other workers', async() => {
        process.env.WORKER_ROLE = 'jobs';
        await setupCluster();
        await ClusterRpc.expose('job.status', async() => ({queue: 3}), {roles: ['jobs']});

        // a request as an http worker would send it, answered to its id
        const replies: unknown[] = [];

        await ClusterEvents.on(ClusterRpc.REPLY, (m) => {
            replies.push(m);
        });
        await ClusterEvents.emit('rpc:job.status', {id: 'r1', from: 'other:1', args: {}});

        expect(replies).toEqual([{id: 'r1', to: 'other:1', ok: true, result: {queue: 3}}]);
    });

    it('gather collects the answers of all workers', async() => {
        await setupCluster();
        await ClusterRpc.exposeAll('metrics', async() => ({worker: BackendCluster.getWorkerId()}));

        const answers = await ClusterRpc.gather('metrics', {}, 30);

        expect(answers).toEqual([{worker: BackendCluster.getWorkerId()}]);
    });

    it('gather without a cluster asks only this process', async() => {
        await ClusterRpc.exposeAll('metrics', async() => 1);

        expect(await ClusterRpc.gather('metrics')).toEqual([1]);
    });

});

describe('BackendCluster.matchesRole', () => {

    const role = process.env.WORKER_ROLE;

    afterEach(() => {
        if (role === undefined) {
            delete process.env.WORKER_ROLE;
        } else {
            process.env.WORKER_ROLE = role;
        }
    });

    it('matches like the ServiceManager role filter', () => {
        delete process.env.WORKER_ROLE;
        expect(BackendCluster.matchesRole(['jobs'])).toBe(true);

        process.env.WORKER_ROLE = 'http';
        expect(BackendCluster.matchesRole(undefined)).toBe(true);
        expect(BackendCluster.matchesRole([])).toBe(true);
        expect(BackendCluster.matchesRole(['jobs'])).toBe(false);
        expect(BackendCluster.matchesRole(['jobs', 'http'])).toBe(true);
    });

});