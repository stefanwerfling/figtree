/* eslint-disable max-classes-per-file */
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Application} from 'express';
import session, {Store} from 'express-session';
import request from 'supertest';
import {BaseHttpServerOptions} from '../../../src/Server/HttpServer/BaseHttpServer.js';
import {HttpServer} from '../../../src/Server/HttpServer/HttpServer.js';

/**
 * Real HttpServer pipeline (helmet, parsers, session, limiter, static) with an
 * observable session store, without listening on a port.
 */
class PipelineServer extends HttpServer {

    public readonly store: Store = new session.MemoryStore();

    public constructor(options: Partial<BaseHttpServerOptions>) {
        super({
            realm: 'test',
            session: {secret: 'x', cookie_path: '/', ssl_path: '', max_age: 60_000, secure: false},
            ...options
        } as BaseHttpServerOptions);
    }

    protected override _getSessionStore(): Store {
        return this.store;
    }

    public async app(): Promise<Application> {
        await this.setup();
        const app = this._express as Application;
        return app;
    }

}

describe('HttpServer pipeline order', () => {

    let publicDir: string;

    beforeAll(async() => {
        publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-public-'));
        await fs.writeFile(path.join(publicDir, 'app.js'), 'console.log(1);');
    });

    afterAll(async() => {
        await fs.rm(publicDir, {recursive: true, force: true});
    });

    it('default: static files run behind the session (cookie set, store used)', async() => {
        const server = new PipelineServer({publicDir: publicDir});
        const setSpy = vi.spyOn(server.store, 'set');
        const res = await request(await server.app()).get('/app.js');

        expect(res.status).toBe(200);
        expect(res.headers['set-cookie']).toBeDefined();
        expect(setSpy).toHaveBeenCalled();
    });

    it('publicDirBeforeSession: static files without session access and cookie, with security headers', async() => {
        const server = new PipelineServer({publicDir: publicDir, publicDirBeforeSession: true});
        const getSpy = vi.spyOn(server.store, 'get');
        const setSpy = vi.spyOn(server.store, 'set');
        const app = await server.app();

        const res = await request(app).get('/app.js').set('Cookie', 'connect.sid=s%3Aabc.def');

        expect(res.status).toBe(200);
        expect(res.text).toBe('console.log(1);');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(res.headers['content-security-policy']).toContain('default-src \'self\'');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(getSpy).not.toHaveBeenCalled();
        expect(setSpy).not.toHaveBeenCalled();
    });

    it('publicDirBeforeSession: unknown paths still go through the session', async() => {
        const server = new PipelineServer({publicDir: publicDir, publicDirBeforeSession: true});
        const res = await request(await server.app()).get('/json/v1/nothing');

        expect(res.status).toBe(404);
        expect(res.headers['set-cookie']).toBeDefined();
    });

    it('security headers are set on responses ended by the body parser', async() => {
        const server = new PipelineServer({});
        const res = await request(await server.app())
        .post('/json/v1/x')
        .set('Content-Type', 'application/json')
        .send('{broken');

        expect(res.status).toBe(400);
        expect(res.headers['content-security-policy']).toContain('default-src \'self\'');
    });

});