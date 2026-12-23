import { SessionData, Store } from 'express-session';
export declare class DbSessionStore extends Store {
    static readonly SWEEP_MS: number;
    static readonly DEFAULT_TTL: number;
    protected _timer: NodeJS.Timeout | null;
    constructor();
    protected static _now(): number;
    protected static _expiresAt(session: SessionData): number;
    protected static _userUnid(session: SessionData): string;
    get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void;
    set(sid: string, session: SessionData, callback?: (err?: unknown) => void): void;
    touch(sid: string, session: SessionData, callback?: (err?: unknown) => void): void;
    destroy(sid: string, callback?: (err?: unknown) => void): void;
    sweep(): Promise<number>;
}
