/* eslint-disable max-classes-per-file -- test fixtures */
import {afterEach, beforeAll, describe, expect, it} from 'vitest';
import bodyParser from 'body-parser';
import express, {Application} from 'express';
import session from 'express-session';
import request from 'supertest';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {BackendCluster} from '../../../src/Application/BackendCluster.js';
import {ClusterJobCoordinator} from '../../../src/Cluster/ClusterJobCoordinator.js';
import {ServiceRoute} from '../../../src/Server/HttpServer/Routes/ServiceRoute.js';
import {ServiceJobAbstract} from '../../../src/Service/ServiceJobAbstract.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';
import {pollUntil} from '../../helpers/wait.js';

const BACKEND_NAME = 'service-route-cluster-jobs-test';

class RouteTestJob extends ServiceJobAbstract {

    public executions = 0;

    public constructor() {
        super('route_job');
        this._cron = '0 0 1 1 *';
        this._clusterLockMinHoldMs = 0;
    }

    protected override async _execute(): Promise<void> {
        this.executions += 1;
    }

}

class RouteTestBackend extends BackendApp<any, any> {

    public constructor() {
        super(BACKEND_NAME);
    }

}

describe('ServiceRoute GET /v1/service/jobs/cluster + invoke', () => {

    let app: Application;
    let job: RouteTestJob;

    beforeAll(async() => {
        const backend = new RouteTestBackend();
        job = new RouteTestJob();
        backend.getServiceManager().add(job);
        await job.start();

        app = express();
        app.use(bodyParser.json());
        app.use(session({secret: 'test', resave: false, saveUninitialized: false}));
        app.use(new ServiceRoute(BACKEND_NAME, false).getExpressRouter());
    });

    afterEach(async() => {
        if (ClusterJobCoordinator.hasInstance()) {
            await ClusterJobCoordinator.getInstance().stop();
        }

        ClusterJobCoordinator.reset();
    });

    it('returns the local view without a cluster', async() => {
        const res = await request(app).get('/json/v1/service/jobs/cluster');

        expect(res.status).toBe(200);
        expect(res.body.scope).toBe('local');
        expect(res.body.jobs).toHaveLength(1);
        expect(res.body.jobs[0]).toMatchObject({name: 'route_job', state: null, locked: false, stale: false});
        expect(res.body.jobs[0].workers[BackendCluster.getWorkerId()]).toMatchObject({
            cron: '0 0 1 1 *',
            exclusive: true
        });
    });

    it('returns the cluster view (scope + shared state) with a coordinator', async() => {
        const store = new IPCSharedStore();
        await store.init();

        const coordinator = ClusterJobCoordinator.initialize(store, {skewCheckIntervalMs: 0, invokeTimeoutMs: 300});
        coordinator.setJobsProvider(() => BackendApp.getInstance(BACKEND_NAME)!.getServiceManager().getJobs());
        await coordinator.start();

        const invoked = await request(app).post('/json/v1/service/invoke').send({name: 'route_job'});
        expect(invoked.status).toBe(200);
        expect(invoked.body.msg).toBe(`started on ${BackendCluster.getWorkerId()}`);

        // wait until the invoked run has recorded its state
        await pollUntil(async() => (await coordinator.getState('route_job'))?.lastResult === 'success');

        const res = await request(app).get('/json/v1/service/jobs/cluster');

        expect(res.status).toBe(200);
        expect(res.body.scope).toBe('host');
        expect(res.body.jobs[0].state).toMatchObject({lastRunBy: BackendCluster.getWorkerId(), lastResult: 'success'});
        expect(job.executions).toBe(1);
    });

});