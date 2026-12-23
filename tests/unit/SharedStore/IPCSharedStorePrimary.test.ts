import cluster from 'cluster';
import {afterEach, describe, expect, it} from 'vitest';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

/**
 * Master side started once, worker requests time out instead of hanging
 */
describe('IPCSharedStore master side', () => {

    it('startPrimary() registers one message listener and is idempotent', async() => {
        const before = cluster.listenerCount('message');
        const first = await IPCSharedStore.startPrimary();
        const second = await IPCSharedStore.startPrimary();

        expect(second).toBe(first);
        expect(cluster.listenerCount('message') - before).toBeLessThanOrEqual(1);

        // a further instance must not answer workers a second time
        const afterStart = cluster.listenerCount('message');
        await new IPCSharedStore().init();
        expect(cluster.listenerCount('message')).toBe(afterStart);
    });

});

describe('IPCSharedStore worker request timeout', () => {

    const descriptor = Object.getOwnPropertyDescriptor(cluster, 'isPrimary');
    const send = process.send;

    afterEach(() => {
        if (descriptor) {
            Object.defineProperty(cluster, 'isPrimary', descriptor);
        }

        process.send = send;
    });

    it('rejects when the master does not answer', async() => {
        Object.defineProperty(cluster, 'isPrimary', {value: false, configurable: true});
        // the test runner uses the IPC channel itself: the request goes nowhere
        process.send = ((): boolean => true) as typeof process.send;

        const store = new IPCSharedStore({requestTimeoutMs: 50});
        const listeners = process.listenerCount('message');

        await expect(store.get('missing')).rejects.toThrow(/no answer from the cluster master/u);
        expect(process.listenerCount('message')).toBe(listeners);
    });

});