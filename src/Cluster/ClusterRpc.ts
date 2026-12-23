import {randomUUID} from 'crypto';
import {BackendCluster} from '../Application/BackendCluster.js';
import {ClusterEvents} from './ClusterEvents.js';

/**
 * Handler of a call. Arguments and result must be JSON.
 */
export type ClusterRpcHandler = (args: unknown) => Promise<unknown>;

/**
 * Options of `ClusterRpc.expose()`.
 */
export type ClusterRpcExposeOptions = {
    /**
     * Worker roles that answer the call (see `BackendCluster.matchesRole()`). Without roles every worker answers
     * and the first answer wins — so a call that changes state should name a role with exactly one worker.
     */
    roles?: string[];
};

/**
 * A pending call of this worker
 */
type ClusterRpcPending = {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
};

/**
 * Reply message
 */
type ClusterRpcReply = {
    id?: unknown;
    to?: unknown;
    ok?: unknown;
    result?: unknown;
    error?: unknown;
};

/**
 * Request message
 */
type ClusterRpcRequest = {
    id?: unknown;
    from?: unknown;
    args?: unknown;
};

/**
 * Calls with an answer between the workers of a cluster, on top of `ClusterEvents`.
 *
 * - `expose(name, handler, {roles})` + `call(name, args)`: the handler runs on a worker of the given roles. A worker
 *   that has the role (or a single process) runs it directly; any other worker sends `rpc:<name>` and waits for the
 *   reply (rejects after the timeout).
 * - `exposeAll(name, handler)` + `gather(name, args)`: every worker answers; the answers that arrive within the wait
 *   time are collected (e.g. merging metrics of all workers).
 *
 * Register the handlers on every worker (the role decides who answers), before `BackendApp` starts the services.
 *
 * @example
 *   await ClusterRpc.expose('storage.gc', async(args) => gc.run(args), {roles: ['jobs']});
 *   const result = await ClusterRpc.call('storage.gc', {dryRun: true}, 60_000);
 */
export class ClusterRpc {

    /**
     * Default timeout of a call (ms)
     */
    public static readonly TIMEOUT_MS = 10_000;

    /**
     * Default wait of a gather (ms)
     */
    public static readonly GATHER_WAIT_MS = 300;

    /**
     * Reply channel
     */
    public static readonly REPLY = 'rpc-reply';

    /**
     * Handlers of calls by name
     * @private
     */
    private static _handlers: Map<string, {handler: ClusterRpcHandler; roles?: string[];}> = new Map();

    /**
     * Handlers of gathers by name
     * @private
     */
    private static _gatherHandlers: Map<string, ClusterRpcHandler> = new Map();

    /**
     * Calls waiting for an answer
     * @private
     */
    private static _pending: Map<string, ClusterRpcPending> = new Map();

    /**
     * Gathers waiting for answers
     * @private
     */
    private static _gathering: Map<string, unknown[]> = new Map();

    /**
     * Reply listener registered
     * @private
     */
    private static _listening: Promise<void> | null = null;

    /**
     * Offer a call
     * @param {string} name
     * @param {ClusterRpcHandler} handler
     * @param {ClusterRpcExposeOptions} options
     */
    public static async expose(name: string, handler: ClusterRpcHandler, options?: ClusterRpcExposeOptions): Promise<void> {
        await ClusterRpc._listen();

        ClusterRpc._handlers.set(name, {handler: handler, roles: options?.roles});

        if (!BackendCluster.matchesRole(options?.roles)) {
            return;
        }

        await ClusterEvents.on(`rpc:${name}`, async(message: unknown) => {
            await ClusterRpc._answer(message as ClusterRpcRequest, handler);
        });
    }

    /**
     * Offer a call that every worker answers (see gather)
     * @param {string} name
     * @param {ClusterRpcHandler} handler
     */
    public static async exposeAll(name: string, handler: ClusterRpcHandler): Promise<void> {
        await ClusterRpc._listen();

        ClusterRpc._gatherHandlers.set(name, handler);

        await ClusterEvents.on(`gather:${name}`, async(message: unknown) => {
            await ClusterRpc._answer(message as ClusterRpcRequest, handler);
        });
    }

    /**
     * Call: directly when this worker answers it, otherwise on a worker that does
     * @param {string} name
     * @param {unknown} args
     * @param {number} timeoutMs
     * @return {T}
     * @template T
     */
    public static async call<T>(name: string, args: unknown = {}, timeoutMs: number = ClusterRpc.TIMEOUT_MS): Promise<T> {
        const local = ClusterRpc._handlers.get(name);

        if (local && (!ClusterEvents.isCluster() || BackendCluster.matchesRole(local.roles))) {
            return await local.handler(args) as T;
        }

        if (!ClusterEvents.isCluster()) {
            throw new Error(`ClusterRpc: no handler ${name}`);
        }

        await ClusterRpc._listen();

        const id = randomUUID();

        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                ClusterRpc._pending.delete(id);
                reject(new Error(`ClusterRpc: ${name} got no answer within ${timeoutMs} ms`));
            }, timeoutMs);

            ClusterRpc._pending.set(id, {resolve: resolve as (value: unknown) => void, reject: reject, timer: timer});

            ClusterEvents.emit(`rpc:${name}`, {id: id, from: BackendCluster.getWorkerId(), args: args}).catch((e: unknown) => {
                ClusterRpc._pending.delete(id);
                clearTimeout(timer);
                reject(e instanceof Error ? e : new Error(String(e)));
            });
        });
    }

    /**
     * Ask every worker (this one included) and collect the answers that arrive within waitMs; without a cluster
     * only this process answers. Failed answers are left out.
     * @param {string} name
     * @param {unknown} args
     * @param {number} waitMs
     * @return {T[]}
     * @template T
     */
    public static async gather<T>(name: string, args: unknown = {}, waitMs: number = ClusterRpc.GATHER_WAIT_MS): Promise<T[]> {
        const handler = ClusterRpc._gatherHandlers.get(name);

        if (!handler) {
            throw new Error(`ClusterRpc: no handler ${name}`);
        }

        if (!ClusterEvents.isCluster()) {
            return [await handler(args) as T];
        }

        const id = randomUUID();
        const answers: unknown[] = [];

        ClusterRpc._gathering.set(id, answers);

        try {
            await ClusterEvents.emit(`gather:${name}`, {id: id, from: BackendCluster.getWorkerId(), args: args});
            await new Promise<void>((resolve) => {
                setTimeout(resolve, waitMs);
            });
        } finally {
            ClusterRpc._gathering.delete(id);
        }

        return answers as T[];
    }

    /**
     * Forget all handlers and pending calls (tests)
     */
    public static reset(): void {
        for (const pending of ClusterRpc._pending.values()) {
            clearTimeout(pending.timer);
        }

        ClusterRpc._handlers = new Map();
        ClusterRpc._gatherHandlers = new Map();
        ClusterRpc._pending = new Map();
        ClusterRpc._gathering = new Map();
        ClusterRpc._listening = null;
    }

    /**
     * Run a handler for a request and send the reply
     * @param {ClusterRpcRequest} m
     * @param {ClusterRpcHandler} handler
     * @private
     */
    private static async _answer(m: ClusterRpcRequest, handler: ClusterRpcHandler): Promise<void> {
        if (typeof m.id !== 'string' || typeof m.from !== 'string') {
            return;
        }

        let reply: ClusterRpcReply;

        try {
            reply = {id: m.id, to: m.from, ok: true, result: await handler(m.args)};
        } catch (e) {
            reply = {id: m.id, to: m.from, ok: false, error: e instanceof Error ? e.message : String(e)};
        }

        await ClusterEvents.emit(ClusterRpc.REPLY, reply);
    }

    /**
     * Listen for replies (once per process)
     * @private
     */
    private static async _listen(): Promise<void> {
        if (ClusterRpc._listening === null) {
            ClusterRpc._listening = ClusterEvents.on(ClusterRpc.REPLY, (message: unknown) => {
                ClusterRpc._onReply(message as ClusterRpcReply);
            });
        }

        await ClusterRpc._listening;
    }

    /**
     * A reply arrived
     * @param {ClusterRpcReply} m
     * @private
     */
    private static _onReply(m: ClusterRpcReply): void {
        if (m.to !== BackendCluster.getWorkerId() || typeof m.id !== 'string') {
            return;
        }

        const gathered = ClusterRpc._gathering.get(m.id);

        if (gathered) {
            if (m.ok === true) {
                gathered.push(m.result);
            }

            return;
        }

        const pending = ClusterRpc._pending.get(m.id);

        if (!pending) {
            return;
        }

        ClusterRpc._pending.delete(m.id);
        clearTimeout(pending.timer);

        if (m.ok === true) {
            pending.resolve(m.result);
        } else {
            pending.reject(new Error(typeof m.error === 'string' ? m.error : 'Call failed on the answering worker'));
        }
    }

}