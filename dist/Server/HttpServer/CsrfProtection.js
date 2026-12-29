import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CsrfError } from './CsrfError.js';
export class CsrfProtection {
    static SECRET_COOKIE = '_csrf';
    static TOKEN_COOKIE = 'XSRF-TOKEN';
    static IGNORE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
    static createToken(secret) {
        const salt = randomBytes(12).toString('base64url');
        return `${salt}.${CsrfProtection._hmac(secret, salt)}`;
    }
    static verifyToken(secret, token) {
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
    static middleware(options) {
        return (req, res, next) => {
            if (!options.cookie && !req.session) {
                next(new Error('misconfigured csrf: cookie is false but no session middleware runs in front'));
                return;
            }
            const secret = CsrfProtection._getSecret(req, res, options);
            req.csrfToken = () => CsrfProtection.createToken(secret);
            if (CsrfProtection.IGNORE_METHODS.has(req.method)) {
                const current = req.cookies?.[CsrfProtection.TOKEN_COOKIE];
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
    static _hmac(secret, salt) {
        return createHmac('sha256', secret).update(salt).digest('base64url');
    }
    static _getSecret(req, res, options) {
        if (options.cookie) {
            const existing = req.cookies?.[CsrfProtection.SECRET_COOKIE];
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
    static _readToken(req) {
        const body = req.body;
        return req.get('x-csrf-token') ??
            req.get('x-xsrf-token') ??
            (body !== null && typeof body === 'object' ? body._csrf : undefined);
    }
}
//# sourceMappingURL=CsrfProtection.js.map