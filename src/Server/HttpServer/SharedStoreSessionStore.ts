import {SessionData, Store} from 'express-session';
import {SharedStore} from '../../SharedStore/SharedStore.js';

/**
 * Options for `SharedStoreSessionStore`.
 */
export type SharedStoreSessionStoreOptions = {
    /** Key prefix inside the SharedStore. Default: `sess:` */
    prefix?: string;
    /**
     * TTL in milliseconds used when the session cookie has neither `expires`
     * nor `maxAge`. Default: 1 day.
     */
    defaultTtlMs?: number;
};

const DEFAULT_PREFIX = 'sess:';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

type Callback = (err?: any) => void;

/**
 * express-session store backed by a FigTree `SharedStore`.
 *
 * With `IPCSharedStore` all workers on one host share sessions through the
 * master process; with `RedisSharedStore` sessions are shared across hosts —
 * no sticky sessions needed at the reverse proxy.
 *
 * Sessions are stored as plain JSON (cloned on write), so the stored value is
 * never shared by reference with the live `req.session` object.
 */
export class SharedStoreSessionStore extends Store {

    private readonly _store: SharedStore;
    private readonly _prefix: string;
    private readonly _defaultTtlMs: number;

    /**
     * Constructor
     * @param {SharedStore} store
     * @param {SharedStoreSessionStoreOptions} options
     */
    public constructor(store: SharedStore, options?: SharedStoreSessionStoreOptions) {
        super();
        this._store = store;
        this._prefix = options?.prefix ?? DEFAULT_PREFIX;
        this._defaultTtlMs = options?.defaultTtlMs ?? DEFAULT_TTL_MS;
    }

    /**
     * Get a session by id.
     * @param {string} sid
     * @param {Function} callback
     */
    public get(sid: string, callback: (err: any, session?: SessionData | null) => void): void {
        this._store.get<SessionData>(this._key(sid)).then(
            (sess) => callback(null, sess ?? null),
            (err) => callback(err)
        );
    }

    /**
     * Create / update a session.
     * @param {string} sid
     * @param {SessionData} session
     * @param {Function} callback
     */
    public set(sid: string, session: SessionData, callback?: Callback): void {
        const ttlMs = this._ttlMs(session);

        if (ttlMs <= 0) {
            this.destroy(sid, callback);
            return;
        }

        const plain = JSON.parse(JSON.stringify(session)) as SessionData;

        this._store.set(this._key(sid), plain, ttlMs).then(
            () => callback?.(),
            (err) => callback?.(err)
        );
    }

    /**
     * Destroy a session.
     * @param {string} sid
     * @param {Function} callback
     */
    public destroy(sid: string, callback?: Callback): void {
        this._store.delete(this._key(sid)).then(
            () => callback?.(),
            (err) => callback?.(err)
        );
    }

    /**
     * Refresh the TTL of a session (rolling sessions / resave=false).
     * @param {string} sid
     * @param {SessionData} session
     * @param {Function} callback
     */
    public touch(sid: string, session: SessionData, callback?: Callback): void {
        this.set(sid, session, callback);
    }

    /**
     * Build the storage key.
     * @param {string} sid
     * @return {string}
     * @private
     */
    private _key(sid: string): string {
        return `${this._prefix}${sid}`;
    }

    /**
     * Derive the TTL from the session cookie (`expires` wins over `maxAge`).
     * @param {SessionData} session
     * @return {number}
     * @private
     */
    private _ttlMs(session: SessionData): number {
        const cookie = session.cookie as {expires?: Date | string | null; maxAge?: number | null;} | undefined;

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