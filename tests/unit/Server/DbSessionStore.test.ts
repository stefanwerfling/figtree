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

        await call((cb) => store.touch('s1', {cookie: {}} as any, cb));
        await call((cb) => store.destroy('s1', cb));

        expect(repo.extend).toHaveBeenCalled();
        expect(repo.removeBySid).toHaveBeenCalledWith('s1');
        expect(await store.sweep()).toBe(2);
    });

});