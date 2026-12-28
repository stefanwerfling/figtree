export declare class SessionTouchThrottle {
    static readonly DEFAULT_TOUCH_AFTER_MS = 60000;
    static readonly DEFAULT_MAX_RATIO = 0.1;
    static readonly DEFAULT_MAX_ENTRIES = 100000;
    protected readonly _lastWrite: Map<string, number>;
    protected readonly _touchAfterMs: number;
    protected readonly _maxRatio: number;
    protected readonly _maxEntries: number;
    constructor(touchAfterMs?: number, maxRatio?: number, maxEntries?: number);
    markWritten(sid: string): void;
    forget(sid: string): void;
    shouldTouch(sid: string, originalMaxAge?: number | null): boolean;
    size(): number;
}
