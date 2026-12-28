export class SessionTouchThrottle {
    static DEFAULT_TOUCH_AFTER_MS = 60_000;
    static DEFAULT_MAX_RATIO = 0.1;
    static DEFAULT_MAX_ENTRIES = 100_000;
    _lastWrite = new Map();
    _touchAfterMs;
    _maxRatio;
    _maxEntries;
    constructor(touchAfterMs = SessionTouchThrottle.DEFAULT_TOUCH_AFTER_MS, maxRatio = SessionTouchThrottle.DEFAULT_MAX_RATIO, maxEntries = SessionTouchThrottle.DEFAULT_MAX_ENTRIES) {
        this._touchAfterMs = Math.max(0, touchAfterMs);
        this._maxRatio = maxRatio;
        this._maxEntries = Math.max(1, maxEntries);
    }
    markWritten(sid) {
        if (this._touchAfterMs === 0) {
            return;
        }
        this._lastWrite.delete(sid);
        this._lastWrite.set(sid, Date.now());
        if (this._lastWrite.size > this._maxEntries) {
            const oldest = this._lastWrite.keys().next();
            if (!oldest.done) {
                this._lastWrite.delete(oldest.value);
            }
        }
    }
    forget(sid) {
        this._lastWrite.delete(sid);
    }
    shouldTouch(sid, originalMaxAge) {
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
    size() {
        return this._lastWrite.size;
    }
}
//# sourceMappingURL=SessionTouchThrottle.js.map