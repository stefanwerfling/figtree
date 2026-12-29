import {Application} from 'express';
import session, {Store} from 'express-session';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {BaseHttpServerOptions} from '../../../src/Server/HttpServer/BaseHttpServer.js';
import {CsrfProtection} from '../../../src/Server/HttpServer/CsrfProtection.js';
import {HttpServer} from '../../../src/Server/HttpServer/HttpServer.js';

/**
 * Real HttpServer pipeline with the csrf option, without listening on a port.
 * No routes: a request that passes the CSRF check ends as 404, a rejected one as 403.
 */
class CsrfServer extends HttpServer {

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
        return this._express as Application;
    }

}

/**
 * Cookie header ("a=1; b=2") from all Set-Cookie headers of the responses, later ones win
 * @param {request.Response[]} responses
 * @return {string}
 */
const cookieHeader = (...responses: request.Response[]): string => {
    const jar = new Map<string, string>();

    for (const res of responses) {
        const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;

        for (const line of setCookie ?? []) {
            const [pair] = line.split(';');
            const eq = pair.indexOf('=');
            jar.set(pair.slice(0, eq), pair.slice(eq + 1));
        }
    }

    return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

/**
 * XSRF-TOKEN value from a response
 * @param {request.Response} res
 * @return {string|undefined}
 */
const xsrfToken = (res: request.Response): string | undefined => {
    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    const line = setCookie?.find((c) => c.startsWith(`${CsrfProtection.TOKEN_COOKIE}=`));

    return line ? decodeURIComponent(line.split(';')[0].slice(CsrfProtection.TOKEN_COOKIE.length + 1)) : undefined;
};

for (const cookie of [false, true]) {
    describe(`CSRF protection (cookie: ${cookie})`, () => {

        it('a GET passes and hands out the token in XSRF-TOKEN', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const res = await request(app).get('/json/v1/x');

            expect(res.status).toBe(404);
            expect(xsrfToken(res)).toMatch(/^[\w-]+\.[\w-]+$/u);
        });

        it('a POST without token is rejected with 403', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const first = await request(app).get('/json/v1/x');
            const res = await request(app).post('/json/v1/x').set('Cookie', cookieHeader(first)).send({a: 1});

            expect(res.status).toBe(403);
            expect(res.body).toEqual({statusCode: '403', msg: 'Invalid CSRF token'});
        });

        it('a POST with the token in X-CSRF-Token, X-XSRF-Token or body._csrf passes', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const first = await request(app).get('/json/v1/x');
            const token = xsrfToken(first) as string;
            const cookies = cookieHeader(first);

            expect((await request(app).post('/json/v1/x').set('Cookie', cookies).set('X-CSRF-Token', token).send({})).status).toBe(404);
            expect((await request(app).put('/json/v1/x').set('Cookie', cookies).set('X-XSRF-Token', token).send({})).status).toBe(404);
            expect((await request(app).delete('/json/v1/x').set('Cookie', cookies).send({_csrf: token})).status).toBe(404);
        });

        it('a token of another client (other secret) is rejected', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const victim = await request(app).get('/json/v1/x');
            const attacker = await request(app).get('/json/v1/x');

            const res = await request(app).post('/json/v1/x')
            .set('Cookie', cookieHeader(victim))
            .set('X-CSRF-Token', xsrfToken(attacker) as string)
            .send({});

            expect(res.status).toBe(403);
        });

        it('a forged or truncated token is rejected', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const first = await request(app).get('/json/v1/x');
            const token = xsrfToken(first) as string;
            const cookies = cookieHeader(first);

            for (const bad of [token.slice(0, -1), `${token}x`, token.split('.')[0], `.${token.split('.')[1]}`, 'a.b']) {
                // eslint-disable-next-line no-await-in-loop -- one request per variant, order irrelevant but keeps output readable
                expect((await request(app).post('/json/v1/x').set('Cookie', cookies).set('X-CSRF-Token', bad).send({})).status).toBe(403);
            }
        });

        it('does not re-issue XSRF-TOKEN while the client holds a valid one', async() => {
            const app = await new CsrfServer({csrf: {cookie: cookie}}).app();
            const first = await request(app).get('/json/v1/x');
            const second = await request(app).get('/json/v1/x').set('Cookie', cookieHeader(first));

            expect(xsrfToken(second)).toBeUndefined();
        });

    });
}

describe('CSRF protection setup', () => {

    it('cookie: false without session fails at setup instead of on every request', async() => {
        await expect(new CsrfServer({csrf: {cookie: false}, session: undefined}).app()).rejects.toThrow(/needs the session/u);
    });

    it('cookie: true works without session (and a server without session no longer fails in the rate limiter)', async() => {
        const app = await new CsrfServer({csrf: {cookie: true}, session: undefined}).app();
        const first = await request(app).get('/json/v1/x');
        const res = await request(app).post('/json/v1/x')
        .set('Cookie', cookieHeader(first))
        .set('X-CSRF-Token', xsrfToken(first) as string)
        .send({});

        expect(res.status).toBe(404);
    });

    it('without the csrf option nothing changes (no token cookie, POST passes)', async() => {
        const app = await new CsrfServer({}).app();
        const get = await request(app).get('/json/v1/x');

        expect(xsrfToken(get)).toBeUndefined();
        expect((await request(app).post('/json/v1/x').send({})).status).toBe(404);
    });

});

describe('CsrfProtection tokens', () => {

    it('a new token per call, each valid for the secret only', () => {
        const a = CsrfProtection.createToken('secret-a');
        const b = CsrfProtection.createToken('secret-a');

        expect(a).not.toBe(b);
        expect(CsrfProtection.verifyToken('secret-a', a)).toBe(true);
        expect(CsrfProtection.verifyToken('secret-a', b)).toBe(true);
        expect(CsrfProtection.verifyToken('secret-b', a)).toBe(false);
    });

    it('rejects non-strings and oversized input', () => {
        expect(CsrfProtection.verifyToken('s', undefined)).toBe(false);
        expect(CsrfProtection.verifyToken('s', ['x.y'])).toBe(false);
        expect(CsrfProtection.verifyToken('s', 'x'.repeat(300))).toBe(false);
    });

});