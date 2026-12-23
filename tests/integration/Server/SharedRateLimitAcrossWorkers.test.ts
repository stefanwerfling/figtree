import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import express, {Application} from 'express';
import request from 'supertest';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {createBruteForceProtection} from '../../../src/Server/HttpServer/Routes/BruteForceProtection.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

/**
 * Two independent Express apps (= two "workers") with their own
 * createBruteForceProtection() instance but the same guard name. With a
 * cluster SharedStore set up, failed attempts on A and B add up.
 */
const buildWorker = (): Application => {
    const app = express();

    app.post(
        '/login',
        createBruteForceProtection({name: 'login', limit: 3, windowMs: 60_000, skipSuccessfulRequests: true}),
        (_req, res) => {
            res.status(401).json({ok: false});
        }
    );

    return app;
};

describe('BruteForceProtection counted across workers via SharedStore', () => {

    let workerA: Application;
    let workerB: Application;

    beforeAll(async() => {
        const shared = new IPCSharedStore();
        await shared.init();
        ClusterRegistry.initialize(shared);

        workerA = buildWorker();
        workerB = buildWorker();
    });

    afterAll(() => {
        (ClusterRegistry as any)._instance = null;
    });

    it('blocks the 4th failed attempt even when attempts are spread over workers', async() => {
        expect((await request(workerA).post('/login')).status).toBe(401);
        expect((await request(workerB).post('/login')).status).toBe(401);
        expect((await request(workerA).post('/login')).status).toBe(401);

        const blocked = await request(workerB).post('/login');
        expect(blocked.status).toBe(429);
        expect(blocked.body.msg).toBe('Too many attempts, please try again later.');
    });

});