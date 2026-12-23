import {afterEach, describe, expect, it} from 'vitest';
import {ClusterMutex} from '../../../src/Cluster/ClusterMutex.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const newStore = async(): Promise<IPCSharedStore> => {
    const store = new IPCSharedStore();
    await store.init();
    return store;
};

const sleep = async(ms: number): Promise<void> => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

describe('ClusterMutex', () => {

    afterEach(() => {
        (ClusterRegistry as any)._instance = null;
    });

    it('runs calls one after another and returns the result', async() => {
        const store = await newStore();
        const order: string[] = [];

        const job = (name: string) => async(): Promise<string> => {
            order.push(`${name}:start`);
            await sleep(30);
            order.push(`${name}:end`);
            return name;
        };

        const results = await Promise.all([
            new ClusterMutex(store, 'm1', {retryMs: 5}).run(job('a')),
            new ClusterMutex(store, 'm1', {retryMs: 5}).run(job('b'))
        ]);

        expect(results).toEqual(['a', 'b']);
        expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
    });

    it('releases the lease when the function throws', async() => {
        const store = await newStore();
        const mutex = new ClusterMutex(store, 'm2', {retryMs: 5});

        await expect(mutex.run(async() => {
            throw new Error('boom');
        })).rejects.toThrow('boom');

        expect(await mutex.run(async() => 'next')).toBe('next');
    });

    it('rejects after maxWaitMs while another holder is active', async() => {
        const store = await newStore();
        const held = store.createLease('m3', {ttlMs: 60_000});

        expect(await held.acquire()).toBe(true);

        const mutex = new ClusterMutex(store, 'm3', {retryMs: 5, maxWaitMs: 40});

        await expect(mutex.run(async() => 'never')).rejects.toThrow(/still held/u);
        await held.release();
    });

    it('renews the lease while a long function runs', async() => {
        const store = await newStore();
        const mutex = new ClusterMutex(store, 'm4', {ttlMs: 60, retryMs: 5});
        let other: boolean | null = null;

        await mutex.run(async() => {
            // longer than the TTL: without renewal another lease could take over
            await sleep(150);
            other = await store.createLease('m4', {ttlMs: 60}).acquire();
        });

        expect(other).toBe(false);
    });

    it('runIfCluster runs directly without a cluster store', async() => {
        expect(ClusterRegistry.hasInstance()).toBe(false);
        expect(await ClusterMutex.runIfCluster('m5', async() => 42)).toBe(42);
    });

    it('runIfCluster uses the cluster store when one is set up', async() => {
        const store = await newStore();
        ClusterRegistry.initialize(store);

        const held = store.createLease('m6', {ttlMs: 60_000});
        await held.acquire();

        await expect(ClusterMutex.runIfCluster('m6', async() => 1, {retryMs: 5, maxWaitMs: 30})).rejects.toThrow(/still held/u);
        await held.release();
        expect(await ClusterMutex.runIfCluster('m6', async() => 2)).toBe(2);
    });

});