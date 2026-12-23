import {Logger} from '../../Logger/Logger.js';
import {SchemaSessionUserData} from 'figtree-schemas';
import {SessionData, Store} from 'express-session';
import {HttpSessionRepository} from '../../Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';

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
     * Start the sweep (first run after one interval, the database may not be ready yet)
     */
    public constructor() {
        super();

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
        const done = userUnid === '' ?
            repository.removeBySid(sid) :
            repository.write(sid, userUnid, JSON.stringify(session), DbSessionStore._expiresAt(session));

        done.then(() => callback?.()).catch((e: unknown) => callback?.(e));
    }

    /**
     * Extend a session
     * @param {string} sid
     * @param {SessionData} session
     * @param {Function} callback
     */
    public override touch(sid: string, session: SessionData, callback?: (err?: unknown) => void): void {
        HttpSessionRepository.getInstance().extend(sid, DbSessionStore._expiresAt(session))
        .then(() => callback?.())
        .catch((e: unknown) => callback?.(e));
    }

    /**
     * Remove a session
     * @param {string} sid
     * @param {Function} callback
     */
    public override destroy(sid: string, callback?: (err?: unknown) => void): void {
        HttpSessionRepository.getInstance().removeBySid(sid)
        .then(() => callback?.())
        .catch((e: unknown) => callback?.(e));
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