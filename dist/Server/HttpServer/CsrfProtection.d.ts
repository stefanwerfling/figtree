import { Request, RequestHandler, Response } from 'express';
declare module 'express-session' {
    interface SessionData {
        csrfSecret?: string;
    }
}
declare global {
    namespace Express {
        interface Request {
            csrfToken?: () => string;
        }
    }
}
export type CsrfProtectionOptions = {
    cookie: boolean;
};
export declare class CsrfProtection {
    static readonly SECRET_COOKIE = "_csrf";
    static readonly TOKEN_COOKIE = "XSRF-TOKEN";
    static readonly IGNORE_METHODS: ReadonlySet<string>;
    static createToken(secret: string): string;
    static verifyToken(secret: string, token: unknown): boolean;
    static middleware(options: CsrfProtectionOptions): RequestHandler;
    protected static _hmac(secret: string, salt: string): string;
    protected static _getSecret(req: Request, res: Response, options: CsrfProtectionOptions): string;
    protected static _readToken(req: Request): unknown;
}
