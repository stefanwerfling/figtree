import { rateLimit } from 'express-rate-limit';
import { SharedStoreRateLimitStore } from '../SharedStoreRateLimitStore.js';
let autoNameCounter = 0;
export const createBruteForceProtection = (options) => {
    const name = options?.name ?? `bf${++autoNameCounter}`;
    return rateLimit({
        windowMs: options?.windowMs ?? 15 * 60 * 1000,
        limit: options?.limit ?? 10,
        skipSuccessfulRequests: options?.skipSuccessfulRequests ?? false,
        skipFailedRequests: options?.skipFailedRequests ?? false,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        store: options?.store ?? new SharedStoreRateLimitStore({ prefix: `rl:bf:${name}:` }),
        handler: (_req, res) => {
            res.status(429).json({
                statusCode: 429,
                msg: options?.message ?? 'Too many attempts, please try again later.'
            });
        }
    });
};
//# sourceMappingURL=BruteForceProtection.js.map