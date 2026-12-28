import { Store } from 'express-session';
import { SessionTouchThrottle } from './SessionTouchThrottle.js';
const DEFAULT_PREFIX = 'sess:';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export class SharedStoreSessionStore extends Store {
    _store;
    _prefix;
    _defaultTtlMs;
    _touchThrottle;
    constructor(store, options) {
        super();
        this._store = store;
        this._prefix = options?.prefix ?? DEFAULT_PREFIX;
        this._defaultTtlMs = options?.defaultTtlMs ?? DEFAULT_TTL_MS;
        this._touchThrottle = new SessionTouchThrottle(options?.touchAfterMs);
    }
    get(sid, callback) {
        this._store.get(this._key(sid)).then((sess) => callback(null, sess ?? null), (err) => callback(err));
    }
    set(sid, session, callback) {
        const ttlMs = this._ttlMs(session);
        if (ttlMs <= 0) {
            this.destroy(sid, callback);
            return;
        }
        const plain = JSON.parse(JSON.stringify(session));
        this._store.set(this._key(sid), plain, ttlMs).then(() => {
            this._touchThrottle.markWritten(sid);
            callback?.();
        }, (err) => callback?.(err));
    }
    destroy(sid, callback) {
        this._touchThrottle.forget(sid);
        this._store.delete(this._key(sid)).then(() => callback?.(), (err) => callback?.(err));
    }
    touch(sid, session, callback) {
        if (!this._touchThrottle.shouldTouch(sid, session.cookie?.originalMaxAge ?? session.cookie?.maxAge)) {
            callback?.();
            return;
        }
        const ttlMs = this._ttlMs(session);
        const key = this._key(sid);
        this._store.get(key).then(async (current) => {
            if (current === undefined || current === null || ttlMs <= 0) {
                return;
            }
            current.cookie = JSON.parse(JSON.stringify(session.cookie));
            await this._store.set(key, current, ttlMs);
            this._touchThrottle.markWritten(sid);
        }).then(() => callback?.(), (err) => callback?.(err));
    }
    _key(sid) {
        return `${this._prefix}${sid}`;
    }
    _ttlMs(session) {
        const cookie = session.cookie;
        if (cookie?.expires) {
            const expires = cookie.expires instanceof Date ? cookie.expires : new Date(cookie.expires);
            const ms = expires.getTime() - Date.now();
            if (!Number.isNaN(ms)) {
                return ms;
            }
        }
        if (typeof cookie?.maxAge === 'number') {
            return cookie.maxAge;
        }
        return this._defaultTtlMs;
    }
}
//# sourceMappingURL=SharedStoreSessionStore.js.map