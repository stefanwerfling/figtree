import {beforeAll, describe, expect, it} from 'vitest';
import express, {Application} from 'express';
import session from 'express-session';
import request from 'supertest';
import {SharedStoreSessionStore} from '../../../src/Server/HttpServer/SharedStoreSessionStore.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

/**
 * Two independent Express apps (= two "workers") share one SharedStore.
 * A session created on worker A must be visible on worker B.
 */
const buildWorker = (name: string, shared: IPCSharedStore): Application => {
    const app = express();

    app.use(session({
        secret: 'test-secret',
        resave: false,
        saveUninitialized: false,
        store: new SharedStoreSessionStore(shared),
        cookie: {maxAge: 60_000}
    }));

    app.post('/login', (req, res) => {
        (req.session as any).user = {id: 42, loggedInOn: name};
        res.json({ok: true});
    });

    app.get('/me', (req, res) => {
        res.json({worker: name, user: (req.session as any).user ?? null});
    });

    app.post('/logout', (req, res) => {
        req.session.destroy(() => res.json({ok: true}));
    });

    return app;
};

describe('Session shared across workers via SharedStore', () => {

    let workerA: Application;
    let workerB: Application;

    beforeAll(async() => {
        const shared = new IPCSharedStore();
        await shared.init();

        workerA = buildWorker('A', shared);
        workerB = buildWorker('B', shared);
    });

    it('a login on worker A is visible on worker B, logout on B is visible on A', async() => {
        const login = await request(workerA).post('/login');
        const cookie = login.headers['set-cookie'];

        expect(cookie).toBeDefined();

        const meB = await request(workerB).get('/me').set('Cookie', cookie);
        expect(meB.body).toEqual({worker: 'B', user: {id: 42, loggedInOn: 'A'}});

        await request(workerB).post('/logout').set('Cookie', cookie);

        const meA = await request(workerA).get('/me').set('Cookie', cookie);
        expect(meA.body).toEqual({worker: 'A', user: null});
    });

});