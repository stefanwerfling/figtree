/* eslint-disable max-classes-per-file */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import express, {Application} from 'express';
import {Store} from 'express-session';
import request from 'supertest';
import {BaseHttpServer, BaseHttpServerOptionSession} from '../../../src/Server/HttpServer/BaseHttpServer.js';
import {SharedStoreSessionStore} from '../../../src/Server/HttpServer/SharedStoreSessionStore.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

/**
 * Builds only the session parser of a BaseHttpServer, backed by a
 * SharedStoreSessionStore, so the store calls of the real FigTree session
 * configuration can be observed.
 */
class SessionServer extends BaseHttpServer {

    public constructor(session: BaseHttpServerOptionSession, protected readonly _store: Store) {
        super({realm: 'test', session: session});
        this._initSession();
    }

    protected override _getSessionStore(): Store {
        return this._store;
    }

}

type Gate = {wait: Promise<void>; open: () => void;};

const gate = (): Gate => {
    let open: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => {
        open = resolve;
    });

    return {wait: wait, open: open};
};

const buildApp = (session: Partial<BaseHttpServerOptionSession>, store: Store, slow?: Gate): Application => {
    const server = new SessionServer({secret: 'x', cookie_path: '/', ssl_path: '', max_age: 3_600_000, ...session}, store);
    const parser = server.getSessionParser();

    if (parser === null) {
        throw new Error('no session parser');
    }

    const app = express();
    app.use(parser);

    app.get('/me', (req, res) => {
        res.json({user: req.session.user ?? null});
    });

    app.post('/login', (req, res) => {
        req.session.user = {isLogin: true, userid: 'u1', role: 'admin'};
        res.json({ok: true});
    });

    app.post('/logout', (req, res) => {
        req.session.user = {isLogin: false, userid: '', role: ''};
        res.json({ok: true});
    });

    app.post('/destroy', (req, res) => {
        req.session.destroy(() => res.json({ok: true}));
    });

    // reads the session, waits, does not modify it
    app.get('/slow', async(req, res) => {
        await slow?.wait;
        res.json({user: req.session.user ?? null});
    });

    return app;
};

const cookieOf = (res: request.Response): string => {
    const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
    return (raw ?? []).map((c) => c.split(';')[0]).join('; ');
};

describe('BaseHttpServer session semantics (resave / saveUninitialized / touch)', () => {

    let shared: IPCSharedStore;

    beforeEach(async() => {
        shared = new IPCSharedStore();
        await shared.init();
    });

    afterEach(async() => {
        await shared.clear();
        vi.restoreAllMocks();
    });

    it('default: an unmodified session is not written back to the store', async() => {
        const store = new SharedStoreSessionStore(shared);
        const app = buildApp({}, store);

        const login = await request(app).post('/login');
        const cookie = cookieOf(login);

        const setSpy = vi.spyOn(store, 'set');

        for (let i = 0; i < 5; i++) {
            // sequential requests on purpose (same session)
            // eslint-disable-next-line no-await-in-loop
            const me = await request(app).get('/me').set('Cookie', cookie);
            expect(me.body.user.isLogin).toBe(true);
        }

        expect(setSpy).not.toHaveBeenCalled();
    });

    it('resave: true restores one store write per request', async() => {
        const store = new SharedStoreSessionStore(shared);
        const app = buildApp({resave: true}, store);

        const cookie = cookieOf(await request(app).post('/login'));
        const setSpy = vi.spyOn(store, 'set');

        await request(app).get('/me').set('Cookie', cookie);
        await request(app).get('/me').set('Cookie', cookie);

        expect(setSpy).toHaveBeenCalledTimes(2);
    });

    it('login and logout changes are persisted', async() => {
        const store = new SharedStoreSessionStore(shared);
        const app = buildApp({}, store);

        const cookie = cookieOf(await request(app).get('/me'));
        expect(cookie).not.toBe('');

        await request(app).post('/login').set('Cookie', cookie);
        expect((await request(app).get('/me').set('Cookie', cookie)).body.user.isLogin).toBe(true);

        await request(app).post('/logout').set('Cookie', cookie);
        expect((await request(app).get('/me').set('Cookie', cookie)).body.user.isLogin).toBe(false);
    });

    it('a parallel unmodified request does not overwrite a login (no lost update)', async() => {
        // touchAfterMs 0: the touch of the slow request really runs
        const store = new SharedStoreSessionStore(shared, {touchAfterMs: 0});
        const slow = gate();
        const app = buildApp({}, store, slow);

        const cookie = cookieOf(await request(app).get('/me'));

        // slow request loads the anonymous session and waits
        const slowReq = request(app).get('/slow').set('Cookie', cookie).then((r) => r);
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });

        await request(app).post('/login').set('Cookie', cookie);

        slow.open();
        await slowReq;

        expect((await request(app).get('/me').set('Cookie', cookie)).body.user.isLogin).toBe(true);
    });

    it('a parallel unmodified request does not resurrect a destroyed session', async() => {
        const store = new SharedStoreSessionStore(shared, {touchAfterMs: 0});
        const slow = gate();
        const app = buildApp({}, store, slow);

        const cookie = cookieOf(await request(app).post('/login'));
        const slowReq = request(app).get('/slow').set('Cookie', cookie).then((r) => r);
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });

        await request(app).post('/destroy').set('Cookie', cookie);

        slow.open();
        await slowReq;

        expect((await shared.keys('sess:')).length).toBe(0);
    });

    it('save_uninitialized: false sets no cookie and writes nothing until the session is modified', async() => {
        const store = new SharedStoreSessionStore(shared);
        const setSpy = vi.spyOn(store, 'set');
        const app = buildApp({save_uninitialized: false}, store);

        const anon = await request(app).get('/me');
        expect(cookieOf(anon)).toBe('');
        expect(setSpy).not.toHaveBeenCalled();

        const login = await request(app).post('/login');
        expect(cookieOf(login)).not.toBe('');
        expect(setSpy).toHaveBeenCalledTimes(1);
    });

    it('default save_uninitialized keeps the cookie on the first request', async() => {
        const store = new SharedStoreSessionStore(shared);
        const app = buildApp({}, store);

        expect(cookieOf(await request(app).get('/me'))).not.toBe('');
    });

});