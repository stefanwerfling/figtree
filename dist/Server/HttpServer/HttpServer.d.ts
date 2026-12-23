import { RateLimitRequestHandler, Store } from 'express-rate-limit';
import { Request, Response } from 'express';
import { BaseHttpCertKey, BaseHttpServer, BaseHttpServerOptionCrypt } from './BaseHttpServer.js';
export declare class HttpServer extends BaseHttpServer {
    protected _limiter: RateLimitRequestHandler | null;
    protected _initExpressUsePre(): void;
    protected _limiterPaths(): string[];
    protected _limiterStore(): Store;
    protected _getCspDirectives(): Record<string, string[]>;
    protected _limiterSkip(request: Request): Promise<boolean>;
    protected _limiterLimit(_request: Request): Promise<number>;
    protected _limiterHandler(req: Request, res: Response): Promise<void>;
    private static _buildSubjectAltNames;
    protected _generateCertAndKey(): Promise<BaseHttpCertKey>;
    protected _getCertAndKey(options: BaseHttpServerOptionCrypt): Promise<BaseHttpCertKey | null>;
    getLimiter(): RateLimitRequestHandler | null;
    resetLimiterIP(ip: string): boolean;
}
