/* eslint-disable max-classes-per-file */
import {describe, it, expect} from 'vitest';
import express from 'express';
import request from 'supertest';
import {BaseHttpServer, BaseHttpServerOptionSession} from '../../../src/Server/HttpServer/BaseHttpServer.js';

/**
 * Builds only the session parser of a BaseHttpServer (no listener).
 */
class SessionOnlyServer extends BaseHttpServer {

    public constructor(session: BaseHttpServerOptionSession) {
        super({realm: 'test', session: session});
        this._initSession();
    }

}

/**
 * Helpers for the session cookie tests
 */
class SessionCookieTest {

    /**
     * Name of the session cookie set by a request against a parser built from the options
     * @param {Partial<BaseHttpServerOptionSession>} options
     * @returns {Promise<string>}
     */
    public static async cookieName(options: Partial<BaseHttpServerOptionSession>): Promise<string> {
        const server = new SessionOnlyServer({secret: 'x', cookie_path: '/', ssl_path: '', max_age: 60_000, ...options});
        const parser = server.getSessionParser();

        if (parser === null) {
            throw new Error('no session parser');
        }

        const app = express();

        app.use(parser);
        app.get('/', (_req, res) => {
            res.send('ok');
        });

        const res = await request(app).get('/');
        const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;

        return (cookies?.[0] ?? '').split('=')[0] ?? '';
    }

}

describe('BaseHttpServer session cookie name', () => {

    it('defaults to connect.sid', async() => {
        expect(await SessionCookieTest.cookieName({})).toBe('connect.sid');
    });

    it('uses cookie_name when set', async() => {
        expect(await SessionCookieTest.cookieName({cookie_name: 'myapp.sid'})).toBe('myapp.sid');
    });

});