import { Logger } from '../../Logger/Logger.js';
import { SchemaSessionUserData } from 'figtree-schemas';
import { Store } from 'express-session';
import { HttpSessionRepository } from '../../Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';
import { SessionTouchThrottle } from './SessionTouchThrottle.js';
export class DbSessionStore extends Store {
    static SWEEP_MS = 60 * 60 * 1000;
    static DEFAULT_TTL = 24 * 60 * 60;
    _timer = null;
    _touchThrottle;
    static ABSENT_TTL_MS = 30_000;
    static ABSENT_MAX_ENTRIES = 100_000;
    _absent = new Map();
    constructor(options) {
        super();
        this._touchThrottle = new SessionTouchThrottle(options?.touchAfterMs);
        this._timer = setInterval(() => {
            this.sweep().catch((e) => {
                Logger.getLogger().warn('DbSessionStore: sweep failed', e);
            });
        }, DbSessionStore.SWEEP_MS);
        this._timer.unref();
    }
    static _now() {
        return Math.floor(Date.now() / 1000);
    }
    static _expiresAt(session) {
        const expires = session.cookie.expires;
        if (expires) {
            return Math.floor(new Date(expires).getTime() / 1000);
        }
        return DbSessionStore._now() + DbSessionStore.DEFAULT_TTL;
    }
    static _userUnid(session) {
        const user = session.user;
        if (!SchemaSessionUserData.validate(user, [])) {
            return '';
        }
        return user.isLogin ? user.userid : '';
    }
    get(sid, callback) {
        HttpSessionRepository.getInstance().findValid(sid, DbSessionStore._now()).then((row) => {
            if (row === null) {
                this._markAbsent(sid);
            }
            else {
                this._absent.delete(sid);
            }
            callback(null, row === null ? null : JSON.parse(row.data));
        }).catch((e) => {
            callback(e);
        });
    }
    set(sid, session, callback) {
        const userUnid = DbSessionStore._userUnid(session);
        const repository = HttpSessionRepository.getInstance();
        let done;
        if (userUnid === '') {
            this._touchThrottle.forget(sid);
            if (this._isAbsent(sid)) {
                callback?.();
                return;
            }
            done = repository.removeBySid(sid);
        }
        else {
            this._absent.delete(sid);
            done = repository.write(sid, userUnid, JSON.stringify(session), DbSessionStore._expiresAt(session)).then(() => {
                this._touchThrottle.markWritten(sid);
            });
        }
        done.then(() => callback?.()).catch((e) => callback?.(e));
    }
    touch(sid, session, callback) {
        const maxAge = session.cookie.originalMaxAge ?? session.cookie.maxAge;
        if (DbSessionStore._userUnid(session) === '' || !this._touchThrottle.shouldTouch(sid, maxAge)) {
            callback?.();
            return;
        }
        HttpSessionRepository.getInstance().extend(sid, DbSessionStore._expiresAt(session))
            .then(() => {
            this._touchThrottle.markWritten(sid);
            callback?.();
        })
            .catch((e) => callback?.(e));
    }
    destroy(sid, callback) {
        this._touchThrottle.forget(sid);
        this._absent.delete(sid);
        HttpSessionRepository.getInstance().removeBySid(sid)
            .then(() => callback?.())
            .catch((e) => callback?.(e));
    }
    _markAbsent(sid) {
        this._absent.delete(sid);
        this._absent.set(sid, Date.now());
        if (this._absent.size > DbSessionStore.ABSENT_MAX_ENTRIES) {
            const oldest = this._absent.keys().next();
            if (!oldest.done) {
                this._absent.delete(oldest.value);
            }
        }
    }
    _isAbsent(sid) {
        const at = this._absent.get(sid);
        if (at === undefined) {
            return false;
        }
        if (Date.now() - at > DbSessionStore.ABSENT_TTL_MS) {
            this._absent.delete(sid);
            return false;
        }
        return true;
    }
    async sweep() {
        const removed = await HttpSessionRepository.getInstance().removeExpired(DbSessionStore._now());
        if (removed > 0) {
            Logger.getLogger().info(`DbSessionStore: ${removed} expired sessions removed`);
        }
        return removed;
    }
}
//# sourceMappingURL=DbSessionStore.js.map