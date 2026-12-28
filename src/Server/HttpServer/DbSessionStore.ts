import {Logger} from '../../Logger/Logger.js';
import {SchemaSessionUserData} from 'figtree-schemas';
import {SessionData, Store} from 'express-session';
import {HttpSessionRepository} from '../../Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';
import {SessionTouchThrottle} from './SessionTouchThrottle.js';

/**
 * Options for `DbSessionStore`.
 */
export type DbSessionStoreOptions = {
    /**
     * Minimum time between two expiry updates (`touch()`) of the same session
     * by this process, in ms. Capped at 10% of the session maxAge. 0 updates on
     * every touch. Default: 60 s. See `SessionTouchThrottle`.
     */
    touchAfterMs?: number;
};

/**
 * express-session store in MariaDB (table http_session) instead of the MemoryStore: logins survive a restart and
 * expired sessions are removed. Only logged-in sessions are written; every other session (a page load without
 * cookie, a logout) is not stored or is deleted, so anonymous requests leave no rows. Shared by all workers and
 * hosts of a cluster without a SharedStore.
 *
 * Setup: add the entity `HttpSession` and the migration `CreateTableHttpSession0000000000002` to the DBLoader of
 * the app and return the store from `BaseHttpServer._getSessionStore()`. Remove the sessions of a locked or
 * deleted user with `HttpSessionRepository.getInstance().removeByUser(unid)`.
 *
 * @example
 *   protected override _getSessionStore(): Store {
 *       return new DbSessionStore();
 *   }
 */
export class DbSessionStore extends Store {

    /**
     * Interval of the expiry sweep (ms)
     */
    public static readonly SWEEP_MS = 60 * 60 * 1000;

    /**
     * Lifetime when the cookie has no expiry (seconds)
     */
    public static readonly DEFAULT_TTL = 24 * 60 * 60;

    /**
     * Sweep timer
     * @protected
     */
    protected _timer: NodeJS.Timeout | null = null;

    /**
     * Touch throttle
     * @protected
     */
    protected readonly _touchThrottle: SessionTouchThrottle;

    /**
     * Max age of a "no row" mark (ms). The mark only has to bridge the time
     * between `get()` and `set()` of one request.
     */
    public static readonly ABSENT_TTL_MS = 30_000;

    /**
     * Max tracked "no row" marks
     */
    public static readonly ABSENT_MAX_ENTRIES = 100_000;

    /**
     * Session ids whose last `get()` in this process found no row (sid → ms)
     * @protected
     */
    protected readonly _absent: Map<string, number> = new Map();

    /**
     * Start the sweep (first run after one interval, the database may not be ready yet)
     * @param {DbSessionStoreOptions} options
     */
    public constructor(options?: DbSessionStoreOptions) {
        super();
        this._touchThrottle = new SessionTouchThrottle(options?.touchAfterMs);

        this._timer = setInterval(() => {
            this.sweep().catch((e: unknown) => {
                Logger.getLogger().warn('DbSessionStore: sweep failed', e);
            });
        }, DbSessionStore.SWEEP_MS);

        this._timer.unref();
    }

    /**
     * Unix seconds
     * @return {number}
     */
    protected static _now(): number {
        return Math.floor(Date.now() / 1000);
    }

    /**
     * Expiry of a session (unix seconds)
     * @param {SessionData} session
     * @return {number}
     */
    protected static _expiresAt(session: SessionData): number {
        const expires = session.cookie.expires;

        if (expires) {
            return Math.floor(new Date(expires).getTime() / 1000);
        }

        return DbSessionStore._now() + DbSessionStore.DEFAULT_TTL;
    }

    /**
     * Logged-in user of a session, '' = not logged in
     * @param {SessionData} session
     * @return {string}
     */
    protected static _userUnid(session: SessionData): string {
        const user = session.user;

        if (!SchemaSessionUserData.validate(user, [])) {
            return '';
        }

        return user.isLogin ? user.userid : '';
    }

    /**
     * Load a session
     * @param {string} sid
     * @param {Function} callback
     */
    public override get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void {
        HttpSessionRepository.getInstance().findValid(sid, DbSessionStore._now()).then((row) => {
            if (row === null) {
                this._markAbsent(sid);
            } else {
                this._absent.delete(sid);
            }

            callback(null, row === null ? null : JSON.parse(row.data) as SessionData);
        }).catch((e: unknown) => {
            callback(e);
        });
    }

    /**
     * Save a session (only logged in, else remove it)
     * @param {string} sid
     * @param {SessionData} session
     * @param {Function} callback
     */
    public override set(sid: string, session: SessionData, callback?: (err?: unknown) => void): void {
        const userUnid = DbSessionStore._userUnid(session);
        const repository = HttpSessionRepository.getInstance();
        let done: Promise<void>;

        if (userUnid === '') {
            this._touchThrottle.forget(sid);

            // The get() of this request found no row: there is nothing to delete.
            // Without that knowledge (new session id, other process) delete as before.
            if (this._isAbsent(sid)) {
                callback?.();
                return;
            }

            done = repository.removeBySid(sid);
        } else {
            this._absent.delete(sid);
            done = repository.write(sid, userUnid, JSON.stringify(session), DbSessionStore._expiresAt(session)).then(() => {
                this._touchThrottle.markWritten(sid);
            });
        }

        done.then(() => callback?.()).catch((e: unknown) => callback?.(e));
    }

    /**
     * Extend a session. Anonymous sessions have no row (see `set()`), so there
     * is nothing to extend; logged-in sessions are throttled per process
     * (see `SessionTouchThrottle`).
     * @param {string} sid
     * @param {SessionData} session
     * @param {Function} callback
     */
    public override touch(sid: string, session: SessionData, callback?: (err?: unknown) => void): void {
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
        .catch((e: unknown) => callback?.(e));
    }

    /**
     * Remove a session
     * @param {string} sid
     * @param {Function} callback
     */
    public override destroy(sid: string, callback?: (err?: unknown) => void): void {
        this._touchThrottle.forget(sid);
        this._absent.delete(sid);
        HttpSessionRepository.getInstance().removeBySid(sid)
        .then(() => callback?.())
        .catch((e: unknown) => callback?.(e));
    }

    /**
     * Remember that no row exists for a session id
     * @param {string} sid
     * @protected
     */
    protected _markAbsent(sid: string): void {
        this._absent.delete(sid);
        this._absent.set(sid, Date.now());

        if (this._absent.size > DbSessionStore.ABSENT_MAX_ENTRIES) {
            const oldest = this._absent.keys().next();

            if (!oldest.done) {
                this._absent.delete(oldest.value);
            }
        }
    }

    /**
     * Is a recent "no row" mark present for the session id?
     * @param {string} sid
     * @return {boolean}
     * @protected
     */
    protected _isAbsent(sid: string): boolean {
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

    /**
     * Remove expired sessions
     * @return {number} removed sessions
     */
    public async sweep(): Promise<number> {
        const removed = await HttpSessionRepository.getInstance().removeExpired(DbSessionStore._now());

        if (removed > 0) {
            Logger.getLogger().info(`DbSessionStore: ${removed} expired sessions removed`);
        }

        return removed;
    }

}