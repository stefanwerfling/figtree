export type ClusterEventHandler = (message: unknown) => void | Promise<void>;
export declare class ClusterEvents {
    static readonly PREFIX = "ev:";
    private static _handlers;
    private static _attached;
    private static _started;
    static isCluster(): boolean;
    static on(channel: string, handler: ClusterEventHandler): Promise<void>;
    static off(channel: string, handler: ClusterEventHandler): void;
    static start(): Promise<void>;
    static isStarted(): boolean;
    static emit(channel: string, message?: unknown): Promise<void>;
    static emitSafe(channel: string, message?: unknown): void;
    static reset(): void;
    private static _attach;
    private static _dispatch;
}
