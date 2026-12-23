import { Store } from 'express-rate-limit';
import { RequestHandler } from 'express';
export type BruteForceProtectionOptions = {
    limit?: number;
    windowMs?: number;
    message?: string;
    skipSuccessfulRequests?: boolean;
    skipFailedRequests?: boolean;
    name?: string;
    store?: Store;
};
export declare const createBruteForceProtection: (options?: BruteForceProtectionOptions) => RequestHandler;
