import rateLimit, {Store} from 'express-rate-limit';
import {RequestHandler} from 'express';
import {SharedStoreRateLimitStore} from '../SharedStoreRateLimitStore.js';

/**
 * Options for brute force protection
 */
export type BruteForceProtectionOptions = {
    /** Maximum number of requests within the window. Default: 10 */
    limit?: number;
    /** Time window in milliseconds. Default: 15 minutes */
    windowMs?: number;
    /** Message returned when limit is exceeded. Default: 'Too many attempts, please try again later.' */
    message?: string;
    /**
     * When true, successful responses (status < 400) are not counted towards
     * the limit. Use for login/brute-force guards so legitimate users are not
     * throttled — only failed attempts count. Default: false.
     */
    skipSuccessfulRequests?: boolean;
    /**
     * When true, failed responses (status >= 400) are not counted towards the
     * limit. Default: false.
     */
    skipFailedRequests?: boolean;
    /**
     * Stable name of this guard, used as counter key prefix (`rl:bf:<name>:`).
     * Set it explicitly in a cluster: every guard with the same name shares one
     * counter cluster-wide. When omitted, guards are numbered in creation order
     * (`bf1`, `bf2`, …) — only consistent if all workers/hosts run the same code.
     */
    name?: string;
    /**
     * Custom express-rate-limit store. Default: `SharedStoreRateLimitStore`
     * (cluster-wide when a cluster SharedStore is set up, in-memory otherwise).
     */
    store?: Store;
};

/**
 * Counter for auto-generated guard names.
 */
let autoNameCounter = 0;

/**
 * Creates a rate limiter middleware to protect endpoints against brute force attacks.
 * Use via the `parser` field in DefaultRouteMethodeDescription.
 *
 * In a cluster (cluster SharedStore set up) the attempts are counted
 * cluster-wide, so switching workers or hosts does not bypass the limit.
 *
 * @example
 * this._post(
 *     this._getUrl('v1', 'login', 'login/'),
 *     false,
 *     handler,
 *     {
 *         parser: createBruteForceProtection({ name: 'login', limit: 10 }),
 *         bodySchema: SchemaLoginRequest,
 *     }
 * );
 *
 * @param {BruteForceProtectionOptions} options
 * @returns {RequestHandler}
 */
export const createBruteForceProtection = (options?: BruteForceProtectionOptions): RequestHandler => {
    const name = options?.name ?? `bf${++autoNameCounter}`;

    return rateLimit({
        windowMs: options?.windowMs ?? 15 * 60 * 1000,
        limit: options?.limit ?? 10,
        skipSuccessfulRequests: options?.skipSuccessfulRequests ?? false,
        skipFailedRequests: options?.skipFailedRequests ?? false,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        store: options?.store ?? new SharedStoreRateLimitStore({prefix: `rl:bf:${name}:`}),
        handler: (_req, res) => {
            res.status(429).json({
                statusCode: 429,
                msg: options?.message ?? 'Too many attempts, please try again later.'
            });
        }
    });
};