export type ClusterRpcHandler = (args: unknown) => Promise<unknown>;
export type ClusterRpcExposeOptions = {
    roles?: string[];
};
export declare class ClusterRpc {
    static readonly TIMEOUT_MS = 10000;
    static readonly GATHER_WAIT_MS = 300;
    static readonly REPLY = "rpc-reply";
    private static _handlers;
    private static _gatherHandlers;
    private static _pending;
    private static _gathering;
    private static _listening;
    static expose(name: string, handler: ClusterRpcHandler, options?: ClusterRpcExposeOptions): Promise<void>;
    static exposeAll(name: string, handler: ClusterRpcHandler): Promise<void>;
    static call<T>(name: string, args?: unknown, timeoutMs?: number): Promise<T>;
    static gather<T>(name: string, args?: unknown, waitMs?: number): Promise<T[]>;
    static reset(): void;
    private static _answer;
    private static _listen;
    private static _onReply;
}
