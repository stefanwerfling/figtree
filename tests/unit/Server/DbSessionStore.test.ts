import {afterEach, describe, expect, it, vi} from 'vitest';
import {HttpSessionRepository} from '../../../src/Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';
import {DbSessionStore} from '../../../src/Server/HttpServer/DbSessionStore.js';

const fakeRepo = (): Record<string, ReturnType<typeof vi.fn>> => ({
    findValid: vi.fn(async() => ({data: JSON.stringify({cookie: {}, user: {isLogin: true, userid: 'u1', role: 'admin'}})})),
    write: vi.fn(async() => undefined),
    extend: vi.fn(async() => undefined),
    removeBySid: vi.fn(async() => undefined),
    removeExpired: vi.fn(async() => 2)
});

const call = async(fn: (cb: (err?: unknown, value?: unknown) => void) => void): Promise<unknown> => new Promise((resolve, reject) => {
    fn((err, value) => err ? reject(err) : resolve(value));
});

describe('DbSessionStore', () => {

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('stores only logged-in sessions', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        const expires = new Date(Date.now() + 3600_000);

        await call((cb) => store.set('s1', {cookie: {expires: expires}, user: {isLogin: true, userid: 'u1', role: 'admin'}} as any, cb));
        await call((cb) => store.set('s2', {cookie: {}} as any, cb));

        expect(repo.write).toHaveBeenCalledWith('s1', 'u1', expect.any(String), Math.floor(expires.getTime() / 1000));
        expect(repo.removeBySid).toHaveBeenCalledWith('s2');
    });

    it('reads, touches, destroys and sweeps', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        const session = await call((cb) => store.get('s1', cb as any)) as any;

        expect(session.user.userid).toBe('u1');

        await call((cb) => store.touch('s1', {cookie: {}, user: {isLogin: true, userid: 'u1', role: 'admin'}} as any, cb));
        await call((cb) => store.destroy('s1', cb));

        expect(repo.extend).toHaveBeenCalled();
        expect(repo.removeBySid).toHaveBeenCalledWith('s1');
        expect(await store.sweep()).toBe(2);
    });

    it('does not touch anonymous sessions (they have no row)', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        await call((cb) => store.touch('anon', {cookie: {}} as any, cb));
        await call((cb) => store.touch('anon2', {cookie: {}, user: {isLogin: false, userid: '', role: ''}} as any, cb));

        expect(repo.extend).not.toHaveBeenCalled();
    });

    it('throttles touch of a logged-in session after a write', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore({touchAfterMs: 60_000});
        const sess = {cookie: {originalMaxAge: 3_600_000, expires: new Date(Date.now() + 3_600_000)},
            user: {isLogin: true, userid: 'u1', role: 'admin'}} as any;

        await call((cb) => store.set('s1', sess, cb));
        await call((cb) => store.touch('s1', sess, cb));
        expect(repo.extend).not.toHaveBeenCalled();

        const eager = new DbSessionStore({touchAfterMs: 0});
        await call((cb) => eager.set('s1', sess, cb));
        await call((cb) => eager.touch('s1', sess, cb));
        expect(repo.extend).toHaveBeenCalledTimes(1);
    });

    it('skips the delete of an anonymous session whose get() found no row', async() => {
        const repo = fakeRepo();
        repo.findValid = vi.fn(async() => null);
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        await call((cb) => store.get('anon', cb as any));
        await call((cb) => store.set('anon', {cookie: {}} as any, cb));

        expect(repo.removeBySid).not.toHaveBeenCalled();
    });

    it('still deletes on logout of a session that has a row', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        await call((cb) => store.get('s1', cb as any));
        await call((cb) => store.set('s1', {cookie: {}, user: {isLogin: false, userid: '', role: ''}} as any, cb));

        expect(repo.removeBySid).toHaveBeenCalledWith('s1');
    });

    it('deletes when nothing is known about the session id (other process / new id)', async() => {
        const repo = fakeRepo();
        vi.spyOn(HttpSessionRepository, 'getInstance').mockReturnValue(repo as any);

        const store = new DbSessionStore();
        await call((cb) => store.set('unknown', {cookie: {}} as any, cb));

        expect(repo.removeBySid).toHaveBeenCalledWith('unknown');
    });

});