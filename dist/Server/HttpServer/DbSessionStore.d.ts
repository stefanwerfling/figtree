import { SessionData, Store } from 'express-session';
import { SessionTouchThrottle } from './SessionTouchThrottle.js';
export type DbSessionStoreOptions = {
    touchAfterMs?: number;
};
export declare class DbSessionStore extends Store {
    static readonly SWEEP_MS: number;
    static readonly DEFAULT_TTL: number;
    protected _timer: NodeJS.Timeout | null;
    protected readonly _touchThrottle: SessionTouchThrottle;
    static readonly ABSENT_TTL_MS = 30000;
    static readonly ABSENT_MAX_ENTRIES = 100000;
    protected readonly _absent: Map<string, number>;
    constructor(options?: DbSessionStoreOptions);
    protected static _now(): number;
    protected static _expiresAt(session: SessionData): number;
    protected static _userUnid(session: SessionData): string;
    get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void;
    set(sid: string, session: SessionData, callback?: (err?: unknown) => void): void;
    touch(sid: string, session: SessionData, callback?: (err?: unknown) => void): void;
    destroy(sid: string, callback?: (err?: unknown) => void): void;
    protected _markAbsent(sid: string): void;
    protected _isAbsent(sid: string): boolean;
    sweep(): Promise<number>;
}
