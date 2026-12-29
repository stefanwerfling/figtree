export class ClusterQueue {
    _options;
    constructor(options = {}) {
        this._options = {
            maxAttempts: options.maxAttempts ?? 5,
            retryDelayMs: options.retryDelayMs ?? 1000,
            retryBackoff: options.retryBackoff ?? 2,
            maxRetryDelayMs: options.maxRetryDelayMs ?? 60_000,
            visibilityMs: options.visibilityMs ?? 30_000,
            maxDeadLetters: options.maxDeadLetters ?? 10_000
        };
    }
    _retryDelay(attempt) {
        const { retryDelayMs, retryBackoff, maxRetryDelayMs } = this._options;
        return Math.min(maxRetryDelayMs, Math.round(retryDelayMs * (retryBackoff ** Math.max(0, attempt - 1))));
    }
    _errorText(error) {
        return error instanceof Error ? error.message : String(error);
    }
}
//# sourceMappingURL=ClusterQueue.js.map