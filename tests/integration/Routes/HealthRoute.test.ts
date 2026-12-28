/* eslint-disable max-classes-per-file */
import express, {Application} from 'express';
import session from 'express-session';
import {ProviderEntry, ServiceImportance, ServiceStatus} from 'figtree-schemas';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {HealthCheckProviderType} from '../../../src/Health/HealthCheckProviderType.js';
import {HealthCheck, IHealthCheckProvider} from '../../../src/Health/IHealthCheckProvider.js';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';
import {HealthRoute, HealthRouteOptions} from '../../../src/Server/HttpServer/Routes/HealthRoute.js';
import {ServiceAbstract} from '../../../src/Service/ServiceAbstract.js';

const BACKEND_NAME = 'health-route-test';

/**
 * Service with a settable status and importance
 */
class StubService extends ServiceAbstract {

    public constructor(name: string, status: ServiceStatus, importance: ServiceImportance = ServiceImportance.Important) {
        super(name);
        this._status = status;
        (this as unknown as {_importance: ServiceImportance;})._importance = importance;
    }

}

class TestBackend extends BackendApp<any, any> {

    public constructor() {
        super(BACKEND_NAME);
    }

    public addService(service: ServiceAbstract): void {
        this._serviceManager.add(service);
    }

}

class HealthProvider implements IHealthCheckProvider {

    public constructor(private readonly _checks: HealthCheck[]) {}

    public getName(): string {
        return 'health';
    }

    public getTitle(): string {
        return 'health';
    }

    public getType(): string {
        return HealthCheckProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: 'health', title: 'health'};
    }

    public getHealthChecks(): HealthCheck[] {
        return this._checks;
    }

}

class HealthOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, IHealthCheckProvider> {

    public constructor(private readonly _provider: IHealthCheckProvider) {
        super();
    }

    public getName(): string {
        return 'HealthOnLoadEvent';
    }

    public async getProviders(): Promise<IHealthCheckProvider[]> {
        return [this._provider];
    }

}

class TestPluginManager extends PluginManager {

    public injectEvent(event: APluginEvent): void {
        this._events.set('test-plugin', [event]);
    }

    public static reset(): void {
        PluginManager._instance = null;
    }

}

const withChecks = (...checks: HealthCheck[]): void => {
    new TestPluginManager('test').injectEvent(new HealthOnLoadEvent(new HealthProvider(checks)));
};

const appWith = (options: HealthRouteOptions = {}, backendName: string = BACKEND_NAME): Application => {
    const app = express();
    app.use(session({secret: 'test-secret', resave: false, saveUninitialized: false}));
    app.use(new HealthRoute(backendName, {cacheMs: 0, ...options}).getExpressRouter());
    return app;
};

describe('HealthRoute GET /json/v1/health', () => {

    let backend: TestBackend;

    beforeEach(() => {
        TestPluginManager.reset();
        backend = new TestBackend();
        backend.addService(new StubService('db', ServiceStatus.Success));
        backend.addService(new StubService('http', ServiceStatus.Success, ServiceImportance.Critical));
    });

    afterEach(() => {
        TestPluginManager.reset();
    });

    it('answers 200 ok without details by default', async() => {
        const res = await request(appWith()).get('/json/v1/health');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({statusCode: 'ok', status: 'ok'});
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('lists service and plugin checks with details enabled', async() => {
        withChecks({name: 'queue', check: async() => true});

        const res = await request(appWith({details: true})).get('/json/v1/health');

        expect(res.status).toBe(200);
        expect(res.body.checks.map((c: {source: string; name: string;}) => `${c.source}:${c.name}`))
        .toEqual(['service:db', 'service:http', 'plugin:queue']);
    });

    it('answers 503 when an Important service is not running', async() => {
        backend.addService(new StubService('cache', ServiceStatus.Error));

        const res = await request(appWith()).get('/json/v1/health');

        expect(res.status).toBe(503);
        expect(res.body).toEqual({statusCode: 'error', status: 'error'});
    });

    it('stays 200 but degraded when only an Optional service is down', async() => {
        backend.addService(new StubService('mailer', ServiceStatus.Error, ServiceImportance.Optional));

        const res = await request(appWith()).get('/json/v1/health');

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('degraded');
    });

    it('a failing critical plugin check gives 503, a failing non-critical one degraded', async() => {
        withChecks({name: 'api', critical: false, check: async() => false});
        expect((await request(appWith()).get('/json/v1/health')).body.status).toBe('degraded');

        withChecks({name: 'api', check: async() => ({ok: false, detail: 'down'})});
        const res = await request(appWith({details: true})).get('/json/v1/health');

        expect(res.status).toBe(503);
        expect(res.body.checks.find((c: {name: string;}) => c.name === 'api').detail).toBe('down');
    });

    it('counts a throwing or hanging plugin check as failed', async() => {
        withChecks(
            {name: 'throws', critical: false, check: async() => {
                throw new Error('boom');
            }},
            {name: 'hangs', critical: false, check: async() => new Promise<boolean>(() => {
                // never settles
            })}
        );

        const res = await request(appWith({details: true, timeoutMs: 50})).get('/json/v1/health');
        const byName = new Map(res.body.checks.map((c: {name: string;}) => [c.name, c]));

        expect(res.status).toBe(200);
        expect(byName.get('throws')).toMatchObject({ok: false, detail: 'boom'});
        expect(byName.get('hangs')).toMatchObject({ok: false, detail: 'timeout after 50 ms'});
    });

    it('reuses the report within cacheMs', async() => {
        let calls = 0;
        withChecks({name: 'counted', check: async() => {
            calls++;
            return true;
        }});

        const app = appWith({cacheMs: 60_000});
        await Promise.all([request(app).get('/json/v1/health'), request(app).get('/json/v1/health')]);
        await request(app).get('/json/v1/health');

        expect(calls).toBe(1);
    });

    it('answers 503 when the backend instance is unknown', async() => {
        const res = await request(appWith({}, 'no-such-backend')).get('/json/v1/health');

        expect(res.status).toBe(503);
    });

});