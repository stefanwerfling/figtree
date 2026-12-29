export class CsrfError extends Error {
    code = 'EBADCSRFTOKEN';
    status = 403;
    statusCode = 403;
    constructor() {
        super('invalid csrf token');
        this.name = 'CsrfError';
    }
}
//# sourceMappingURL=CsrfError.js.map