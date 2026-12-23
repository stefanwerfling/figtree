import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Options} from 'express-rate-limit';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {SharedStoreRateLimitStore} from '../../../src/Server/HttpServer/SharedStoreRateLimitStore.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const OPTIONS = {windowMs: 1000} as Options;

describe('SharedStoreRateLimitStore', () => {

    let shared: IPCSharedStore;

    beforeEach(async() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        (ClusterRegistry as any)._instance = null;
        shared = new IPCSharedStore();
        await shared.init();
    });

    afterEach(async() => {
        (ClusterRegistry as any)._instance = null;
        await shared.clear();
        vi.useRealTimers();
    });

    it('falls back to an in-memory store without a cluster', async() => {
        const store = new SharedStoreRateLimitStore({prefix: 'rl:t:'});
        store.init(OPTIONS);

        expect(store.isShared()).toBe(false);
        expect((await store.increment('1.2.3.4')).totalHits).toBe(1);
        expect((await store.increment('1.2.3.4')).totalHits).toBe(2);
        expect(await shared.has('rl:t:1.2.3.4')).toBe(false);

        store.shutdown();
    });

    it('uses the cluster SharedStore once it is set up (lazy resolution)', async() => {
        const store = new SharedStoreRateLimitStore({prefix: 'rl:t:'});
        store.init(OPTIONS);

        ClusterRegistry.initialize(shared);

        expect(store.isShared()).toBe(true);

        const res = await store.increment('1.2.3.4');
        expect(res.totalHits).toBe(1);
        expect(res.resetTime).toEqual(new Date(Date.now() + 1000));
        expect(await shared.get('rl:t:1.2.3.4')).toBe(1);
    });

    it('two store instances with the same prefix share one counter', async() => {
        const a = new SharedStoreRateLimitStore({prefix: 'rl:t:', sharedStore: shared});
        const b = new SharedStoreRateLimitStore({prefix: 'rl:t:', sharedStore: shared});
        a.init(OPTIONS);
        b.init(OPTIONS);

        await a.increment('ip');
        await b.increment('ip');
        const res = await a.increment('ip');

        expect(res.totalHits).toBe(3);
    });

    it('different prefixes keep counters apart', async() => {
        const a = new SharedStoreRateLimitStore({prefix: 'rl:a:', sharedStore: shared});
        const b = new SharedStoreRateLimitStore({prefix: 'rl:b:', sharedStore: shared});
        a.init(OPTIONS);
        b.init(OPTIONS);

        await a.increment('ip');
        const res = await b.increment('ip');

        expect(res.totalHits).toBe(1);
    });

    it('decrement and resetKey act on the shared counter', async() => {
        const store = new SharedStoreRateLimitStore({prefix: 'rl:t:', sharedStore: shared});
        store.init(OPTIONS);

        await store.increment('ip');
        await store.increment('ip');
        await store.decrement('ip');
        expect(await shared.get('rl:t:ip')).toBe(1);

        await store.resetKey('ip');
        expect(await shared.has('rl:t:ip')).toBe(false);
    });

    it('starts a new window after windowMs', async() => {
        const store = new SharedStoreRateLimitStore({prefix: 'rl:t:', sharedStore: shared});
        store.init(OPTIONS);

        await store.increment('ip');
        await store.increment('ip');
        vi.advanceTimersByTime(1001);

        expect((await store.increment('ip')).totalHits).toBe(1);
    });

});