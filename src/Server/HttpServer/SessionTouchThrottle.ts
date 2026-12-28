/**
 * Per-process throttle for express-session `touch()` calls.
 *
 * With `resave: false`, express-session calls `store.touch()` on every request
 * of an existing, unmodified session. For a remote store (IPC master, Redis,
 * database) that is one write per request although only the TTL moves.
 *
 * The throttle remembers when a session was last written (set or touch) by
 * this process and lets a touch through only when that is longer ago than
 * the touch window. The window is `min(touchAfterMs, maxRatio * cookie.originalMaxAge)`,
 * so short-lived sessions still get refreshed in time.
 *
 * Effect on the session lifetime:
 * - Non-rolling sessions (FigTree default): the browser cookie expires at
 *   "last modification + maxAge" and every modification is a `set()`, so the
 *   store TTL never ends before the cookie — skipped touches change nothing.
 * - Rolling sessions: the store TTL may lag behind the cookie by at most the
 *   touch window (same trade-off as `touchAfter` in connect-mongo).
 *
 * In a cluster every worker throttles on its own, so a session is written at
 * most once per window and worker. The map is bounded; when it is full the
 * oldest entries are dropped, which only causes an extra (harmless) touch.
 */
export class SessionTouchThrottle {

    /**
     * Default touch window (ms)
     */
    public static readonly DEFAULT_TOUCH_AFTER_MS = 60_000;

    /**
     * Default max share of the session maxAge used as window
     */
    public static readonly DEFAULT_MAX_RATIO = 0.1;

    /**
     * Default max tracked sessions per process
     */
    public static readonly DEFAULT_MAX_ENTRIES = 100_000;

    /**
     * Last write per session id (ms since epoch), insertion ordered
     * @protected
     */
    protected readonly _lastWrite: Map<string, number> = new Map();

    /**
     * Touch window (ms), 0 = throttle disabled
     * @protected
     */
    protected readonly _touchAfterMs: number;

    /**
     * Max share of the session maxAge used as window
     * @protected
     */
    protected readonly _maxRatio: number;

    /**
     * Max tracked sessions
     * @protected
     */
    protected readonly _maxEntries: number;

    /**
     * Constructor
     * @param {number} touchAfterMs touch window in ms, 0 disables the throttle (touch on every call)
     * @param {number} maxRatio max share of cookie.originalMaxAge used as window
     * @param {number} maxEntries max tracked sessions
     */
    public constructor(
        touchAfterMs: number = SessionTouchThrottle.DEFAULT_TOUCH_AFTER_MS,
        maxRatio: number = SessionTouchThrottle.DEFAULT_MAX_RATIO,
        maxEntries: number = SessionTouchThrottle.DEFAULT_MAX_ENTRIES
    ) {
        this._touchAfterMs = Math.max(0, touchAfterMs);
        this._maxRatio = maxRatio;
        this._maxEntries = Math.max(1, maxEntries);
    }

    /**
     * Remember a write (set or executed touch) of a session
     * @param {string} sid
     */
    public markWritten(sid: string): void {
        if (this._touchAfterMs === 0) {
            return;
        }

        // re-insert so the map stays ordered by last write
        this._lastWrite.delete(sid);
        this._lastWrite.set(sid, Date.now());

        if (this._lastWrite.size > this._maxEntries) {
            const oldest = this._lastWrite.keys().next();

            if (!oldest.done) {
                this._lastWrite.delete(oldest.value);
            }
        }
    }

    /**
     * Forget a session (destroyed)
     * @param {string} sid
     */
    public forget(sid: string): void {
        this._lastWrite.delete(sid);
    }

    /**
     * Should a touch of this session be written to the store?
     * @param {string} sid
     * @param {number|null|undefined} originalMaxAge cookie.originalMaxAge of the session (ms)
     * @return {boolean}
     */
    public shouldTouch(sid: string, originalMaxAge?: number | null): boolean {
        if (this._touchAfterMs === 0) {
            return true;
        }

        const last = this._lastWrite.get(sid);

        if (last === undefined) {
            return true;
        }

        let windowMs = this._touchAfterMs;

        if (typeof originalMaxAge === 'number' && originalMaxAge > 0) {
            windowMs = Math.min(windowMs, originalMaxAge * this._maxRatio);
        }

        return Date.now() - last >= windowMs;
    }

    /**
     * Number of tracked sessions
     * @return {number}
     */
    public size(): number {
        return this._lastWrite.size;
    }

}