/**
 * Error passed to `next()` on a missing or wrong token (403, like csurf)
 */
export class CsrfError extends Error {

    public readonly code = 'EBADCSRFTOKEN';

    public readonly status = 403;

    public readonly statusCode = 403;

    public constructor() {
        super('invalid csrf token');
        this.name = 'CsrfError';
    }

}