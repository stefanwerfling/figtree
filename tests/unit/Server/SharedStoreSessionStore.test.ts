import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SessionData} from 'express-session';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {getClusterSharedStore} from '../../../src/Cluster/getClusterSharedStore.js';
import {SharedStoreSessionStore} from '../../../src/Server/HttpServer/SharedStoreSessionStore.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const call = <T>(fn: (cb: (err?: any, val?: T) => void) => void): Promise<T | undefined> =>
    new Promise((resolve, reject) => {
        fn((err, val) => err ? reject(err) : resolve(val));
    });

const makeSession = (cookie: Record<string, unknown>, extra: Record<string, unknown> = {}): SessionData =>
    ({cookie: cookie, ...extra}) as unknown as SessionData;

describe('SharedStoreSessionStore', () => {

    let shared: IPCSharedStore;
    let store: SharedStoreSessionStore;

    beforeEach(async() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        shared = new IPCSharedStore();
        await shared.init();
        store = new SharedStoreSessionStore(shared);
    });

    afterEach(async() => {
        await shared.clear();
        vi.useRealTimers();
    });

    it('stores and loads a session under the sess: prefix', async() => {
        await call((cb) => store.set('abc', makeSession({maxAge: 1000}, {user: {id: 1}}), cb));

        expect(await shared.has('sess:abc')).toBe(true);

        const loaded = await call<SessionData | null>((cb) => store.get('abc', cb));
        expect((loaded as any).user).toEqual({id: 1});
    });

    it('returns null for an unknown session', async() => {
        const loaded = await call<SessionData | null>((cb) => store.get('nope', cb));

        expect(loaded).toBeNull();
    });

    it('stores a clone, not the live object', async() => {
        const sess = makeSession({maxAge: 1000}, {user: {id: 1}});
        await call((cb) => store.set('abc', sess, cb));

        (sess as any).user.id = 2;

        const loaded = await call<SessionData | null>((cb) => store.get('abc', cb));
        expect((loaded as any).user.id).toBe(1);
    });

    it('expires the session after cookie.expires', async() => {
        const expires = new Date(Date.now() + 500);
        await call((cb) => store.set('abc', makeSession({expires: expires}), cb));

        vi.advanceTimersByTime(499);
        expect(await shared.has('sess:abc')).toBe(true);

        vi.advanceTimersByTime(2);
        expect(await shared.has('sess:abc')).toBe(false);
    });

    it('accepts expires as ISO string (JSON round-trip)', async() => {
        const expires = new Date(Date.now() + 500).toISOString();
        await call((cb) => store.set('abc', makeSession({expires: expires}), cb));

        vi.advanceTimersByTime(501);
        expect(await shared.has('sess:abc')).toBe(false);
    });

    it('falls back to maxAge, then to the default TTL', async() => {
        await call((cb) => store.set('a', makeSession({maxAge: 300}), cb));
        await call((cb) => store.set('b', makeSession({}), cb));

        vi.advanceTimersByTime(301);
        expect(await shared.has('sess:a')).toBe(false);
        expect(await shared.has('sess:b')).toBe(true);

        vi.advanceTimersByTime(24 * 60 * 60 * 1000);
        expect(await shared.has('sess:b')).toBe(false);
    });

    it('destroys a session and drops already-expired ones on set', async() => {
        await call((cb) => store.set('abc', makeSession({maxAge: 1000}), cb));
        await call((cb) => store.destroy('abc', cb));
        expect(await shared.has('sess:abc')).toBe(false);

        await call((cb) => store.set('old', makeSession({expires: new Date(Date.now() - 1)}), cb));
        expect(await shared.has('sess:old')).toBe(false);
    });

    it('touch refreshes the TTL', async() => {
        await call((cb) => store.set('abc', makeSession({maxAge: 1000}), cb));
        vi.advanceTimersByTime(800);
        await call((cb) => store.touch('abc', makeSession({maxAge: 1000}), cb));
        vi.advanceTimersByTime(800);

        expect(await shared.has('sess:abc')).toBe(true);
    });

    it('throttles touch: no store write inside the touch window', async() => {
        const throttled = new SharedStoreSessionStore(shared, {touchAfterMs: 60_000});
        const sess = makeSession({maxAge: 3_600_000, originalMaxAge: 3_600_000});
        await call((cb) => throttled.set('t', sess, cb));

        const spy = vi.spyOn(shared, 'set');

        vi.advanceTimersByTime(30_000);
        await call((cb) => throttled.touch('t', sess, cb));
        expect(spy).not.toHaveBeenCalled();

        vi.advanceTimersByTime(30_000);
        await call((cb) => throttled.touch('t', sess, cb));
        expect(spy).toHaveBeenCalledTimes(1);
    });

    it('touchAfterMs 0 writes on every touch', async() => {
        const eager = new SharedStoreSessionStore(shared, {touchAfterMs: 0});
        const sess = makeSession({maxAge: 3_600_000, originalMaxAge: 3_600_000});
        await call((cb) => eager.set('t', sess, cb));

        const spy = vi.spyOn(shared, 'set');
        await call((cb) => eager.touch('t', sess, cb));
        await call((cb) => eager.touch('t', sess, cb));

        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('honors a custom prefix', async() => {
        const custom = new SharedStoreSessionStore(shared, {prefix: 'app:s:'});
        await call((cb) => custom.set('abc', makeSession({maxAge: 1000}), cb));

        expect(await shared.has('app:s:abc')).toBe(true);
    });

});

describe('getClusterSharedStore', () => {

    afterEach(() => {
        (ClusterRegistry as any)._instance = null;
    });

    it('returns null without a ClusterRegistry', () => {
        (ClusterRegistry as any)._instance = null;

        expect(getClusterSharedStore()).toBeNull();
    });

    it('returns the registry store once initialized', () => {
        const shared = new IPCSharedStore();
        ClusterRegistry.initialize(shared);

        expect(getClusterSharedStore()).toBe(shared);
    });

});