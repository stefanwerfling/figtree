import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {RedisClient} from '../../../src/Db/RedisDb/RedisClient.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';

/**
 * Single-process tests run as cluster.isPrimary === true, so IPCSharedStore
 * executes increment/decrement directly on the master-side map.
 */
describe('IPCSharedStore increment/decrement', () => {

    let store: IPCSharedStore;

    beforeEach(async() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        store = new IPCSharedStore();
        await store.init();
    });

    afterEach(async() => {
        await store.clear();
        vi.useRealTimers();
    });

    it('starts a new window at 1 with resetAt = now + windowMs', async() => {
        const res = await store.increment('rl:a', 1000);

        expect(res.count).toBe(1);
        expect(res.resetAt).toBe(Date.now() + 1000);
    });

    it('counts up within the window without extending the TTL', async() => {
        const first = await store.increment('rl:a', 1000);
        vi.advanceTimersByTime(400);
        const second = await store.increment('rl:a', 1000);
        const third = await store.increment('rl:a', 1000);

        expect(second.count).toBe(2);
        expect(third.count).toBe(3);
        expect(third.resetAt).toBe(first.resetAt);
    });

    it('restarts at 1 after the window expired', async() => {
        await store.increment('rl:a', 1000);
        await store.increment('rl:a', 1000);
        vi.advanceTimersByTime(1001);

        const res = await store.increment('rl:a', 1000);

        expect(res.count).toBe(1);
        expect(await store.get('rl:a')).toBe(1);
    });

    it('keeps counters per key separate', async() => {
        await store.increment('rl:a', 1000);
        await store.increment('rl:a', 1000);
        const b = await store.increment('rl:b', 1000);

        expect(b.count).toBe(1);
    });

    it('decrement lowers the count, floors at 0 and keeps the TTL', async() => {
        const first = await store.increment('rl:a', 1000);
        await store.increment('rl:a', 1000);

        await store.decrement('rl:a');
        expect(await store.get('rl:a')).toBe(1);

        await store.decrement('rl:a');
        await store.decrement('rl:a');
        expect(await store.get('rl:a')).toBe(0);

        const next = await store.increment('rl:a', 1000);
        expect(next.count).toBe(1);
        expect(next.resetAt).toBe(first.resetAt);
    });

    it('decrement on a missing key is a no-op', async() => {
        await store.decrement('missing');

        expect(await store.has('missing')).toBe(false);
    });

    it('delete removes the counter so the next increment starts fresh', async() => {
        await store.increment('rl:a', 1000);
        vi.advanceTimersByTime(500);
        await store.delete('rl:a');

        const res = await store.increment('rl:a', 1000);

        expect(res.count).toBe(1);
        expect(res.resetAt).toBe(Date.now() + 1000);
    });

});

describe('RedisSharedStore increment/decrement', () => {

    const makeStore = (evalImpl: (...args: any[]) => Promise<any>): {store: RedisSharedStore; evalMock: ReturnType<typeof vi.fn>;} => {
        const evalMock = vi.fn(evalImpl);
        const client = new RedisClient({url: 'redis://localhost:6379'});

        // replace the underlying node-redis client with a minimal mock
        (client as any)._client = {eval: evalMock};

        return {store: new RedisSharedStore(client, 'ns'), evalMock: evalMock};
    };

    it('passes the namespaced key and window to the Lua script and maps the result', async() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

        const {store, evalMock} = makeStore(async() => [3, 750]);
        const res = await store.increment('rl:x', 1000);

        expect(res).toEqual({count: 3, resetAt: Date.now() + 750});

        const [script, opts] = evalMock.mock.calls[0];
        expect(script).toContain('incr');
        expect(script).toContain('pexpire');
        expect(opts).toEqual({keys: ['ns:rl:x'], arguments: ['1000']});

        vi.useRealTimers();
    });

    it('decrement evaluates the floor-0 script on the namespaced key', async() => {
        const {store, evalMock} = makeStore(async() => 0);

        await store.decrement('rl:x');

        const [script, opts] = evalMock.mock.calls[0];
        expect(script).toContain('decr');
        expect(opts).toEqual({keys: ['ns:rl:x'], arguments: []});
    });

});