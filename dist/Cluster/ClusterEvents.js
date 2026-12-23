import { Logger } from '../Logger/Logger.js';
import { getClusterSharedStore } from './getClusterSharedStore.js';
export class ClusterEvents {
    static PREFIX = 'ev:';
    static _handlers = new Map();
    static _attached = new Set();
    static _started = false;
    static isCluster() {
        return getClusterSharedStore() !== null;
    }
    static async on(channel, handler) {
        const list = ClusterEvents._handlers.get(channel) ?? [];
        list.push(handler);
        ClusterEvents._handlers.set(channel, list);
        if (ClusterEvents._started) {
            await ClusterEvents._attach(channel);
        }
    }
    static off(channel, handler) {
        const list = ClusterEvents._handlers.get(channel);
        if (!list) {
            return;
        }
        const rest = list.filter((h) => h !== handler);
        if (rest.length === 0) {
            ClusterEvents._handlers.delete(channel);
        }
        else {
            ClusterEvents._handlers.set(channel, rest);
        }
    }
    static async start() {
        if (!ClusterEvents.isCluster()) {
            return;
        }
        ClusterEvents._started = true;
        await Promise.all([...ClusterEvents._handlers.keys()].map(async (channel) => ClusterEvents._attach(channel)));
    }
    static isStarted() {
        return ClusterEvents._started;
    }
    static async emit(channel, message = {}) {
        const store = getClusterSharedStore();
        if (store && ClusterEvents._started) {
            await store.publish(`${ClusterEvents.PREFIX}${channel}`, message);
            return;
        }
        await ClusterEvents._dispatch(channel, message);
    }
    static emitSafe(channel, message = {}) {
        ClusterEvents.emit(channel, message).catch((e) => {
            Logger.getLogger().warn?.(`ClusterEvents: could not send ${channel}`, e);
        });
    }
    static reset() {
        ClusterEvents._handlers = new Map();
        ClusterEvents._attached = new Set();
        ClusterEvents._started = false;
    }
    static async _attach(channel) {
        const store = getClusterSharedStore();
        if (!store || ClusterEvents._attached.has(channel)) {
            return;
        }
        ClusterEvents._attached.add(channel);
        await store.subscribe(`${ClusterEvents.PREFIX}${channel}`, async (message) => ClusterEvents._dispatch(channel, message));
    }
    static async _dispatch(channel, message) {
        for (const handler of ClusterEvents._handlers.get(channel) ?? []) {
            try {
                await handler(message);
            }
            catch (e) {
                Logger.getLogger().error(`ClusterEvents: handler of ${channel} failed`, e);
            }
        }
    }
}
//# sourceMappingURL=ClusterEvents.js.map