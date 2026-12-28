import { SessionData, Store } from 'express-session';
import { SharedStore } from '../../SharedStore/SharedStore.js';
export type SharedStoreSessionStoreOptions = {
    prefix?: string;
    defaultTtlMs?: number;
    touchAfterMs?: number;
};
type Callback = (err?: any) => void;
export declare class SharedStoreSessionStore extends Store {
    private readonly _store;
    private readonly _prefix;
    private readonly _defaultTtlMs;
    private readonly _touchThrottle;
    constructor(store: SharedStore, options?: SharedStoreSessionStoreOptions);
    get(sid: string, callback: (err: any, session?: SessionData | null) => void): void;
    set(sid: string, session: SessionData, callback?: Callback): void;
    destroy(sid: string, callback?: Callback): void;
    touch(sid: string, session: SessionData, callback?: Callback): void;
    private _key;
    private _ttlMs;
}
export {};
