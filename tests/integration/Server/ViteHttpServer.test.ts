/* eslint-disable max-classes-per-file */
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Application} from 'express';
import request from 'supertest';
import {Vts} from 'vts';
import {DefaultRoute} from '../../../src/Server/HttpServer/Routes/DefaultRoute.js';
import {ViteHttpServer, ViteHttpServerOptions} from '../../../src/Server/HttpServer/ViteHttpServer.js';

const SchemaOk = Vts.object({statusCode: Vts.string()});

/**
 * One JSON API route
 */
class ApiRoute extends DefaultRoute {

    public constructor() {
        super();
        this._get('/json/v1/x', false, async() => ({statusCode: 'ok'}), {responseBodySchema: SchemaOk});
    }

}

/**
 * Exposes the express app and the vite dev server for teardown
 */
class TestViteServer extends ViteHttpServer {

    public app(): Application {
        return this._express as Application;
    }

    public async closeAll(): Promise<void> {
        await this.stopVite();
        this.close();
    }

}

describe('ViteHttpServer', () => {

    let dir: string;
    let server: TestViteServer;

    beforeAll(async() => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-vite-'));
        await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><html><head></head><body>spa</body></html>');

        server = new TestViteServer({
            realm: 'test',
            session: {secret: 'x', cookie_path: '/', ssl_path: '', max_age: 60_000, secure: false},
            routes: [new ApiRoute()],
            vitePublicDir: dir
        } as ViteHttpServerOptions);

        await server.setup();
    }, 30_000);

    afterAll(async() => {
        await server.closeAll();
        await fs.rm(dir, {recursive: true, force: true});
    });

    it('API routes are reachable (not swallowed by the SPA fallback)', async() => {
        const res = await request(server.app()).get('/json/v1/x');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({statusCode: 'ok'});
    });

    it('unknown paths fall back to the transformed index.html', async() => {
        const res = await request(server.app()).get('/some/client/route').set('Accept', 'text/html');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/html');
        expect(res.text).toContain('spa');
        // transformIndexHtml injects the Vite client
        expect(res.text).toContain('/@vite/client');
    });

    it('non-GET requests and non-HTML requests do not get the index.html', async() => {
        const post = await request(server.app()).post('/json/v1/unknown').set('Accept', 'application/json');
        const json = await request(server.app()).get('/json/v1/unknown').set('Accept', 'application/json');

        expect(post.status).toBe(404);
        expect(json.status).toBe(404);
    });

});