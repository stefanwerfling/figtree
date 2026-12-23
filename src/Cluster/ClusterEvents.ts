import {Logger} from '../Logger/Logger.js';
import {getClusterSharedStore} from './getClusterSharedStore.js';

/**
 * Handler of a cluster event. May be async.
 */
export type ClusterEventHandler = (message: unknown) => void | Promise<void>;

/**
 * Events between the workers of a cluster on top of the cluster SharedStore Pub/Sub (IPC through the master, or
 * Redis). Without a cluster the handlers of this process are called directly, so callers never need to know the
 * mode: `emit()` always reaches every worker, this one included.
 *
 * Handlers can be registered at any time. They are attached to the store by `start()`, which `BackendApp.start()`
 * calls after `_initServices()` (i.e. after `setupClusterRegistryFromConfig()`); handlers registered later are
 * attached at once. Messages must be JSON.
 *
 * @example
 *   await ClusterEvents.on('settings', (msg) => settings.apply(msg));
 *   ClusterEvents.emitSafe('settings', {key: 'theme', value: 'dark'});
 */
export class ClusterEvents {

    /**
     * Channel prefix in the shared store
     */
    public static readonly PREFIX = 'ev:';

    /**
     * Registered handlers per channel
     * @private
     */
    private static _handlers: Map<string, ClusterEventHandler[]> = new Map();

    /**
     * Channels attached to the store
     * @private
     */
    private static _attached: Set<string> = new Set();

    /**
     * Attached to a cluster store
     * @private
     */
    private static _started: boolean = false;

    /**
     * Is a cluster store set up
     * @return {boolean}
     */
    public static isCluster(): boolean {
        return getClusterSharedStore() !== null;
    }

    /**
     * Register a handler
     * @param {string} channel
     * @param {ClusterEventHandler} handler
     */
    public static async on(channel: string, handler: ClusterEventHandler): Promise<void> {
        const list = ClusterEvents._handlers.get(channel) ?? [];

        list.push(handler);
        ClusterEvents._handlers.set(channel, list);

        if (ClusterEvents._started) {
            await ClusterEvents._attach(channel);
        }
    }

    /**
     * Remove a handler (the channel stays attached to the store)
     * @param {string} channel
     * @param {ClusterEventHandler} handler
     */
    public static off(channel: string, handler: ClusterEventHandler): void {
        const list = ClusterEvents._handlers.get(channel);

        if (!list) {
            return;
        }

        const rest = list.filter((h) => h !== handler);

        if (rest.length === 0) {
            ClusterEvents._handlers.delete(channel);
        } else {
            ClusterEvents._handlers.set(channel, rest);
        }
    }

    /**
     * Attach all registered channels to the cluster store (no-op without cluster; idempotent)
     */
    public static async start(): Promise<void> {
        if (!ClusterEvents.isCluster()) {
            return;
        }

        ClusterEvents._started = true;

        await Promise.all([...ClusterEvents._handlers.keys()].map(async(channel) => ClusterEvents._attach(channel)));
    }

    /**
     * Is attached to a cluster store
     * @return {boolean}
     */
    public static isStarted(): boolean {
        return ClusterEvents._started;
    }

    /**
     * Send an event to every worker, this one included
     * @param {string} channel
     * @param {unknown} message
     */
    public static async emit(channel: string, message: unknown = {}): Promise<void> {
        const store = getClusterSharedStore();

        if (store && ClusterEvents._started) {
            await store.publish(`${ClusterEvents.PREFIX}${channel}`, message);
            return;
        }

        await ClusterEvents._dispatch(channel, message);
    }

    /**
     * Send an event and never fail (logged instead)
     * @param {string} channel
     * @param {unknown} message
     */
    public static emitSafe(channel: string, message: unknown = {}): void {
        ClusterEvents.emit(channel, message).catch((e: unknown) => {
            Logger.getLogger().warn?.(`ClusterEvents: could not send ${channel}`, e);
        });
    }

    /**
     * Forget all handlers and the store binding (tests)
     */
    public static reset(): void {
        ClusterEvents._handlers = new Map();
        ClusterEvents._attached = new Set();
        ClusterEvents._started = false;
    }

    /**
     * Subscribe one channel at the store
     * @param {string} channel
     * @private
     */
    private static async _attach(channel: string): Promise<void> {
        const store = getClusterSharedStore();

        if (!store || ClusterEvents._attached.has(channel)) {
            return;
        }

        ClusterEvents._attached.add(channel);
        await store.subscribe(`${ClusterEvents.PREFIX}${channel}`, async(message: unknown) => ClusterEvents._dispatch(channel, message));
    }

    /**
     * Call the local handlers of a channel in order (errors are logged, the others still run)
     * @param {string} channel
     * @param {unknown} message
     * @private
     */
    private static async _dispatch(channel: string, message: unknown): Promise<void> {
        for (const handler of ClusterEvents._handlers.get(channel) ?? []) {
            try {
                // eslint-disable-next-line no-await-in-loop -- handlers of a channel run in order
                await handler(message);
            } catch (e) {
                Logger.getLogger().error(`ClusterEvents: handler of ${channel} failed`, e);
            }
        }
    }

}