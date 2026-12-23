import { randomUUID } from 'crypto';
import { BackendCluster } from '../Application/BackendCluster.js';
import { ClusterEvents } from './ClusterEvents.js';
export class ClusterRpc {
    static TIMEOUT_MS = 10_000;
    static GATHER_WAIT_MS = 300;
    static REPLY = 'rpc-reply';
    static _handlers = new Map();
    static _gatherHandlers = new Map();
    static _pending = new Map();
    static _gathering = new Map();
    static _listening = null;
    static async expose(name, handler, options) {
        await ClusterRpc._listen();
        ClusterRpc._handlers.set(name, { handler: handler, roles: options?.roles });
        if (!BackendCluster.matchesRole(options?.roles)) {
            return;
        }
        await ClusterEvents.on(`rpc:${name}`, async (message) => {
            await ClusterRpc._answer(message, handler);
        });
    }
    static async exposeAll(name, handler) {
        await ClusterRpc._listen();
        ClusterRpc._gatherHandlers.set(name, handler);
        await ClusterEvents.on(`gather:${name}`, async (message) => {
            await ClusterRpc._answer(message, handler);
        });
    }
    static async call(name, args = {}, timeoutMs = ClusterRpc.TIMEOUT_MS) {
        const local = ClusterRpc._handlers.get(name);
        if (local && (!ClusterEvents.isCluster() || BackendCluster.matchesRole(local.roles))) {
            return await local.handler(args);
        }
        if (!ClusterEvents.isCluster()) {
            throw new Error(`ClusterRpc: no handler ${name}`);
        }
        await ClusterRpc._listen();
        const id = randomUUID();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                ClusterRpc._pending.delete(id);
                reject(new Error(`ClusterRpc: ${name} got no answer within ${timeoutMs} ms`));
            }, timeoutMs);
            ClusterRpc._pending.set(id, { resolve: resolve, reject: reject, timer: timer });
            ClusterEvents.emit(`rpc:${name}`, { id: id, from: BackendCluster.getWorkerId(), args: args }).catch((e) => {
                ClusterRpc._pending.delete(id);
                clearTimeout(timer);
                reject(e instanceof Error ? e : new Error(String(e)));
            });
        });
    }
    static async gather(name, args = {}, waitMs = ClusterRpc.GATHER_WAIT_MS) {
        const handler = ClusterRpc._gatherHandlers.get(name);
        if (!handler) {
            throw new Error(`ClusterRpc: no handler ${name}`);
        }
        if (!ClusterEvents.isCluster()) {
            return [await handler(args)];
        }
        const id = randomUUID();
        const answers = [];
        ClusterRpc._gathering.set(id, answers);
        try {
            await ClusterEvents.emit(`gather:${name}`, { id: id, from: BackendCluster.getWorkerId(), args: args });
            await new Promise((resolve) => {
                setTimeout(resolve, waitMs);
            });
        }
        finally {
            ClusterRpc._gathering.delete(id);
        }
        return answers;
    }
    static reset() {
        for (const pending of ClusterRpc._pending.values()) {
            clearTimeout(pending.timer);
        }
        ClusterRpc._handlers = new Map();
        ClusterRpc._gatherHandlers = new Map();
        ClusterRpc._pending = new Map();
        ClusterRpc._gathering = new Map();
        ClusterRpc._listening = null;
    }
    static async _answer(m, handler) {
        if (typeof m.id !== 'string' || typeof m.from !== 'string') {
            return;
        }
        let reply;
        try {
            reply = { id: m.id, to: m.from, ok: true, result: await handler(m.args) };
        }
        catch (e) {
            reply = { id: m.id, to: m.from, ok: false, error: e instanceof Error ? e.message : String(e) };
        }
        await ClusterEvents.emit(ClusterRpc.REPLY, reply);
    }
    static async _listen() {
        if (ClusterRpc._listening === null) {
            ClusterRpc._listening = ClusterEvents.on(ClusterRpc.REPLY, (message) => {
                ClusterRpc._onReply(message);
            });
        }
        await ClusterRpc._listening;
    }
    static _onReply(m) {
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
        }
        else {
            pending.reject(new Error(typeof m.error === 'string' ? m.error : 'Call failed on the answering worker'));
        }
    }
}
//# sourceMappingURL=ClusterRpc.js.map