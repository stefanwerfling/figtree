import {afterEach, describe, expect, it, vi} from 'vitest';
import {ClusterEvents} from '../../../src/Cluster/ClusterEvents.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const setupCluster = async(): Promise<IPCSharedStore> => {
    const store = new IPCSharedStore();
    await store.init();
    ClusterRegistry.initialize(store);
    return store;
};

describe('ClusterEvents', () => {

    afterEach(() => {
        ClusterEvents.reset();
        (ClusterRegistry as any)._instance = null;
        vi.restoreAllMocks();
    });

    it('delivers locally without a cluster', async() => {
        const got: unknown[] = [];

        await ClusterEvents.on('a', (m) => {
            got.push(m);
        });
        await ClusterEvents.start();
        await ClusterEvents.emit('a', {x: 1});

        expect(ClusterEvents.isCluster()).toBe(false);
        expect(ClusterEvents.isStarted()).toBe(false);
        expect(got).toEqual([{x: 1}]);
    });

    it('goes through the store once started in a cluster', async() => {
        const store = await setupCluster();
        const publish = vi.spyOn(store, 'publish');
        const got: unknown[] = [];

        await ClusterEvents.on('b', (m) => {
            got.push(m);
        });
        await ClusterEvents.start();
        await ClusterEvents.emit('b', {y: 2});

        expect(publish).toHaveBeenCalledWith(`${ClusterEvents.PREFIX}b`, {y: 2});
        expect(got).toEqual([{y: 2}]);
    });

    it('attaches handlers registered after start', async() => {
        const store = await setupCluster();
        const subscribe = vi.spyOn(store, 'subscribe');

        await ClusterEvents.start();
        await ClusterEvents.on('late', () => undefined);
        await ClusterEvents.on('late', () => undefined);

        expect(subscribe).toHaveBeenCalledTimes(1);
    });

    it('runs the other handlers when one fails', async() => {
        const got: string[] = [];

        await ClusterEvents.on('c', () => {
            throw new Error('boom');
        });
        await ClusterEvents.on('c', () => {
            got.push('second');
        });
        await ClusterEvents.emit('c');

        expect(got).toEqual(['second']);
    });

    it('off removes a handler', async() => {
        let calls = 0;
        const handler = (): void => {
            calls++;
        };

        await ClusterEvents.on('d', handler);
        ClusterEvents.off('d', handler);
        await ClusterEvents.emit('d');

        expect(calls).toBe(0);
    });

    it('emitSafe never throws', async() => {
        await setupCluster();
        await ClusterEvents.start();

        vi.spyOn(ClusterRegistry.getInstance().getStore(), 'publish').mockRejectedValue(new Error('down'));

        expect(() => ClusterEvents.emitSafe('e')).not.toThrow();
        await new Promise((resolve) => {
            setTimeout(resolve, 10);
        });
    });

});