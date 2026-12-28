/* eslint-disable max-classes-per-file */
import {describe, expect, it} from 'vitest';
import express, {Application} from 'express';
import helmet from 'helmet';
import request from 'supertest';
import {BaseHttpServerOptions} from '../../../src/Server/HttpServer/BaseHttpServer.js';
import {HttpServer} from '../../../src/Server/HttpServer/HttpServer.js';

/**
 * Exposes the pre-route pipeline of HttpServer (helmet, limiter, parsers).
 */
class PipelineServer extends HttpServer {

    public constructor() {
        super({realm: 'test'} as unknown as BaseHttpServerOptions);
    }

    public build(): Application {
        this._initExpress();
        this._initExpressUsePre();

        const app = this._express as Application;
        app.get('/', (_req, res) => {
            res.send('ok');
        });

        return app;
    }

    public csp(): Record<string, string[]> {
        return this._getCspDirectives();
    }

}

const securityHeaders = (headers: Record<string, string>): Record<string, string> => {
    const {date: _date, etag: _etag, 'content-length': _len, 'content-type': _type, connection: _conn, ...rest} = headers;
    return rest;
};

describe('HttpServer security headers', () => {

    it('sends the same headers as helmet() followed by helmet.contentSecurityPolicy()', async() => {
        const server = new PipelineServer();
        const actual = await request(server.build()).get('/');

        const reference = express();
        reference.use(helmet());
        reference.use(helmet.contentSecurityPolicy({directives: server.csp()}));
        reference.get('/', (_req, res) => {
            res.send('ok');
        });

        const expected = await request(reference).get('/');

        expect(securityHeaders(actual.headers)).toEqual(securityHeaders(expected.headers));
        expect(actual.headers['content-security-policy']).toContain('default-src \'self\'');
        expect(actual.headers['content-security-policy']).toContain('object-src \'none\'');
    });

});