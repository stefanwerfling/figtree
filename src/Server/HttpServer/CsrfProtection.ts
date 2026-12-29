import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {NextFunction, Request, RequestHandler, Response} from 'express';
import {CsrfError} from './CsrfError.js';

declare module 'express-session' {
    interface SessionData {

        /**
         * CSRF secret (CsrfProtection with `cookie: false`)
         */
        csrfSecret?: string;
    }
}

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {

            /**
             * Return a fresh CSRF token for this client (set by CsrfProtection)
             */
            csrfToken?: () => string;
        }
    }
}

/**
 * CSRF protection options
 */
export type CsrfProtectionOptions = {

    /**
     * true: keep the secret in an httpOnly cookie (`_csrf`) — works without a session.
     * false: keep the secret in the session (`req.session.csrfSecret`) — needs the session middleware in front and a
     * store that keeps anonymous sessions (not `DbSessionStore`, which stores logged-in sessions only).
     */
    cookie: boolean;
};

/**
 * CSRF protection (synchronizer token, csurf compatible): methods other than GET / HEAD / OPTIONS must send a token
 * in the header `X-CSRF-Token` or `X-XSRF-Token`, or in the body field `_csrf`.
 *
 * The token is handed to the client in the readable cookie `XSRF-TOKEN` (read by axios / Angular automatically) and
 * via `req.csrfToken()`. Tokens are `salt.hmac(secret, salt)` — a new one per issue (no BREACH-style reuse), all valid
 * as long as the secret lives (cookie or session).
 */
export class CsrfProtection {

    /**
     * Cookie with the secret (cookie mode)
     */
    public static readonly SECRET_COOKIE = '_csrf';

    /**
     * Readable cookie with a token for the client
     */
    public static readonly TOKEN_COOKIE = 'XSRF-TOKEN';

    /**
     * Methods that need no token
     */
    public static readonly IGNORE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

    /**
     * Create a token for a secret
     * @param {string} secret
     * @return {string}
     */
    public static createToken(secret: string): string {
        const salt = randomBytes(12).toString('base64url');
        return `${salt}.${CsrfProtection._hmac(secret, salt)}`;
    }

    /**
     * Verify a token against a secret (constant time)
     * @param {string} secret
     * @param {unknown} token
     * @return {boolean}
     */
    public static verifyToken(secret: string, token: unknown): boolean {
        if (typeof token !== 'string' || token.length > 256) {
            return false;
        }

        const dot = token.indexOf('.');

        if (dot <= 0) {
            return false;
        }

        const expected = Buffer.from(CsrfProtection._hmac(secret, token.slice(0, dot)));
        const given = Buffer.from(token.slice(dot + 1));

        return expected.length === given.length && timingSafeEqual(expected, given);
    }

    /**
     * Create the express middleware
     * @param {CsrfProtectionOptions} options
     * @return {RequestHandler}
     */
    public static middleware(options: CsrfProtectionOptions): RequestHandler {
        return (req: Request, res: Response, next: NextFunction): void => {
            if (!options.cookie && !req.session) {
                next(new Error('misconfigured csrf: cookie is false but no session middleware runs in front'));
                return;
            }

            const secret = CsrfProtection._getSecret(req, res, options);

            req.csrfToken = (): string => CsrfProtection.createToken(secret);

            if (CsrfProtection.IGNORE_METHODS.has(req.method)) {
                const current: unknown = req.cookies?.[CsrfProtection.TOKEN_COOKIE];

                // only (re)issue when missing or bound to another secret — no Set-Cookie on every GET
                if (!CsrfProtection.verifyToken(secret, current)) {
                    res.cookie(CsrfProtection.TOKEN_COOKIE, CsrfProtection.createToken(secret), {
                        httpOnly: false,
                        sameSite: 'lax',
                        secure: req.secure,
                        path: '/'
                    });
                }

                next();
                return;
            }

            if (!CsrfProtection.verifyToken(secret, CsrfProtection._readToken(req))) {
                next(new CsrfError());
                return;
            }

            next();
        };
    }

    /**
     * HMAC
     * @param {string} secret
     * @param {string} salt
     * @return {string}
     * @protected
     */
    protected static _hmac(secret: string, salt: string): string {
        return createHmac('sha256', secret).update(salt).digest('base64url');
    }

    /**
     * Read the secret, create it when missing
     * @param {Request} req
     * @param {Response} res
     * @param {CsrfProtectionOptions} options
     * @return {string}
     * @protected
     */
    protected static _getSecret(req: Request, res: Response, options: CsrfProtectionOptions): string {
        if (options.cookie) {
            const existing: unknown = req.cookies?.[CsrfProtection.SECRET_COOKIE];

            if (typeof existing === 'string' && (/^[A-Za-z0-9_-]{32,64}$/u).test(existing)) {
                return existing;
            }

            const secret = randomBytes(24).toString('base64url');

            res.cookie(CsrfProtection.SECRET_COOKIE, secret, {
                httpOnly: true,
                sameSite: 'lax',
                secure: req.secure,
                path: '/'
            });

            return secret;
        }

        if (!req.session.csrfSecret) {
            req.session.csrfSecret = randomBytes(24).toString('base64url');
        }

        return req.session.csrfSecret;
    }

    /**
     * Token sent by the client
     * @param {Request} req
     * @return {unknown}
     * @protected
     */
    protected static _readToken(req: Request): unknown {
        const body: unknown = req.body;

        return req.get('x-csrf-token') ??
            req.get('x-xsrf-token') ??
            (body !== null && typeof body === 'object' ? (body as Record<string, unknown>)._csrf : undefined);
    }

}