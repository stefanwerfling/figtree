import {afterEach, describe, expect, it} from 'vitest';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {ClusterWindowCounter} from '../../../src/Cluster/ClusterWindowCounter.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

describe('ClusterWindowCounter', () => {

    afterEach(() => {
        (ClusterRegistry as any)._instance = null;
    });

    it('counts locally without a cluster and expires the window', async() => {
        const c = new ClusterWindowCounter('t1:', 40);

        expect(await c.add('u')).toBe(1);
        expect(await c.add('u')).toBe(2);
        expect(await c.count('u')).toBe(2);
        expect(await c.count('other')).toBe(0);

        await new Promise((resolve) => {
            setTimeout(resolve, 60);
        });

        expect(await c.count('u')).toBe(0);
        expect(await c.add('u')).toBe(1);
    });

    it('reset forgets a key', async() => {
        const c = new ClusterWindowCounter('t2:', 60_000);

        await c.add('u');
        await c.reset('u');

        expect(await c.count('u')).toBe(0);
    });

    it('counts in the cluster store, shared by all instances', async() => {
        const store = new IPCSharedStore();
        await store.init();
        ClusterRegistry.initialize(store);

        const a = new ClusterWindowCounter('t3:', 60_000);
        const b = new ClusterWindowCounter('t3:', 60_000);

        await a.add('u');
        await b.add('u');

        expect(await a.count('u')).toBe(2);
        expect(await store.get('t3:u')).toBe(2);

        await b.reset('u');
        expect(await a.count('u')).toBe(0);
    });

});