import { Logger } from '../../Logger/Logger.js';
import { SchemaSessionUserData } from 'figtree-schemas';
import { Store } from 'express-session';
import { HttpSessionRepository } from '../../Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';
export class DbSessionStore extends Store {
    static SWEEP_MS = 60 * 60 * 1000;
    static DEFAULT_TTL = 24 * 60 * 60;
    _timer = null;
    constructor() {
        super();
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
            callback(null, row === null ? null : JSON.parse(row.data));
        }).catch((e) => {
            callback(e);
        });
    }
    set(sid, session, callback) {
        const userUnid = DbSessionStore._userUnid(session);
        const repository = HttpSessionRepository.getInstance();
        const done = userUnid === '' ?
            repository.removeBySid(sid) :
            repository.write(sid, userUnid, JSON.stringify(session), DbSessionStore._expiresAt(session));
        done.then(() => callback?.()).catch((e) => callback?.(e));
    }
    touch(sid, session, callback) {
        HttpSessionRepository.getInstance().extend(sid, DbSessionStore._expiresAt(session))
            .then(() => callback?.())
            .catch((e) => callback?.(e));
    }
    destroy(sid, callback) {
        HttpSessionRepository.getInstance().removeBySid(sid)
            .then(() => callback?.())
            .catch((e) => callback?.(e));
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