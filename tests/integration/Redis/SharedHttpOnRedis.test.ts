import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import express, {Application} from 'express';
import session from 'express-session';
import request from 'supertest';
import {createBruteForceProtection} from '../../../src/Server/HttpServer/Routes/BruteForceProtection.js';
import {SharedStoreRateLimitStore} from '../../../src/Server/HttpServer/SharedStoreRateLimitStore.js';
import {SharedStoreSessionStore} from '../../../src/Server/HttpServer/SharedStoreSessionStore.js';
import {RedisSharedStore} from '../../../src/SharedStore/RedisSharedStore.js';
import {RedisTestEnv, SKIP_REDIS, testNamespace} from '../../helpers/redis.js';

/**
 * Two Express apps, each with its own Redis connection = two hosts behind a
 * reverse proxy without sticky sessions.
 */
const buildHost = (name: string, store: RedisSharedStore): Application => {
    const app = express();

    app.use(session({
        secret: 'test-secret',
        resave: false,
        saveUninitialized: false,
        store: new SharedStoreSessionStore(store),
        cookie: {maxAge: 60_000}
    }));

    app.post('/login', (req, res) => {
        (req.session as any).user = {id: 7, on: name};
        res.json({ok: true});
    });

    app.get('/me', (req, res) => {
        res.json({host: name, user: (req.session as any).user ?? null});
    });

    app.post('/logout', (req, res) => {
        req.session.destroy(() => res.json({ok: true}));
    });

    app.post(
        '/guarded',
        createBruteForceProtection({
            name: 'guarded',
            limit: 3,
            windowMs: 60_000,
            store: new SharedStoreRateLimitStore({prefix: 'rl:bf:guarded:', sharedStore: store})
        }),
        (_req, res) => {
            res.status(401).json({ok: false});
        }
    );

    return app;
};

describe.skipIf(SKIP_REDIS)('Sessions and rate limits shared across hosts via Redis', () => {

    const env = new RedisTestEnv();
    let hostA: Application;
    let hostB: Application;

    beforeAll(async() => {
        const ns = testNamespace('http');
        hostA = buildHost('A', await env.store(ns));
        hostB = buildHost('B', await env.store(ns));
    });

    afterAll(async() => {
        await env.teardown();
    });

    it('a session created on host A is valid on host B; logout on B ends it on A', async() => {
        const login = await request(hostA).post('/login');
        const cookie = login.headers['set-cookie'];

        const meB = await request(hostB).get('/me').set('Cookie', cookie);
        expect(meB.body).toEqual({host: 'B', user: {id: 7, on: 'A'}});

        await request(hostB).post('/logout').set('Cookie', cookie);

        const meA = await request(hostA).get('/me').set('Cookie', cookie);
        expect(meA.body).toEqual({host: 'A', user: null});
    });

    it('failed attempts on both hosts add up to one limit', async() => {
        expect((await request(hostA).post('/guarded')).status).toBe(401);
        expect((await request(hostB).post('/guarded')).status).toBe(401);
        expect((await request(hostA).post('/guarded')).status).toBe(401);
        expect((await request(hostB).post('/guarded')).status).toBe(429);
    });

});