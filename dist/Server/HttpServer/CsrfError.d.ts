export declare class CsrfError extends Error {
    readonly code = "EBADCSRFTOKEN";
    readonly status = 403;
    readonly statusCode = 403;
    constructor();
}
