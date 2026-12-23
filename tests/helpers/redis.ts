import {randomUUID} from 'crypto';
import {RedisClient} from '../../src/Db/RedisDb/RedisClient.js';
import {RedisSharedStore} from '../../src/SharedStore/RedisSharedStore.js';

/**
 * Redis integration tests run only when `FIGTREE_TEST_REDIS_URL` is set, e.g.
 *   FIGTREE_TEST_REDIS_URL=redis://127.0.0.1:6390/15 npx vitest run tests/integration/Redis
 * or simply `npm run test:redis` (starts a throw-away Docker container).
 *
 * Use a dedicated DB index (`/15`) — tests only touch their own namespace, but
 * better safe than sorry.
 */
export const REDIS_TEST_URL = process.env.FIGTREE_TEST_REDIS_URL ?? '';

/**
 * True when Redis tests should be skipped.
 */
export const SKIP_REDIS = REDIS_TEST_URL === '';

/**
 * Unique namespace per test file / run so parallel runs never collide.
 * @param {string} label
 * @return {string}
 */
export const testNamespace = (label: string): string => `ft-test-${label}-${randomUUID().slice(0, 8)}`;

/**
 * Create and connect a fresh RedisClient (one connection per "host").
 * @return {RedisClient}
 */
export const connectTestClient = async(): Promise<RedisClient> => {
    const client = new RedisClient({url: REDIS_TEST_URL});
    await client.connect();

    return client;
};

/**
 * Tracks clients/stores created by a test file and tears them down.
 */
export class RedisTestEnv {

    private readonly _clients: RedisClient[] = [];
    private readonly _stores: RedisSharedStore[] = [];

    /**
     * Create a store on its own connection — simulates a separate host.
     * @param {string} namespace
     * @return {RedisSharedStore}
     */
    public async store(namespace: string): Promise<RedisSharedStore> {
        const client = await connectTestClient();
        this._clients.push(client);

        const store = new RedisSharedStore(client, namespace);
        await store.init();
        this._stores.push(store);

        return store;
    }

    /**
     * Clear all namespaces used and close every connection (incl. the lazily
     * created Pub/Sub subscriber connections).
     */
    public async teardown(): Promise<void> {
        for (const store of this._stores) {
            // eslint-disable-next-line no-await-in-loop -- sequential cleanup, order irrelevant but keeps logs readable
            await store.clear().catch(() => undefined);

            const sub = (store as any)._subscriberClient as RedisClient | null;

            if (sub) {
                // eslint-disable-next-line no-await-in-loop -- sequential cleanup
                await sub.disconnect().catch(() => undefined);
            }
        }

        await Promise.all(this._clients.map((c) => c.disconnect().catch(() => undefined)));

        this._stores.length = 0;
        this._clients.length = 0;
    }

}

/**
 * Poll until `predicate` is true or the timeout hits (Pub/Sub / timers).
 * @param {Function} predicate
 * @param {number} timeoutMs
 */
export const waitFor = async(predicate: () => boolean, timeoutMs: number = 2000): Promise<void> => {
    const start = Date.now();

    while (!predicate()) {
        if (Date.now() - start > timeoutMs) {
            throw new Error(`waitFor: condition not met within ${timeoutMs}ms`);
        }

        // eslint-disable-next-line no-await-in-loop -- polling loop
        await new Promise((r) => {
            setTimeout(r, 10);
        });
    }
};

/**
 * Sleep helper.
 * @param {number} ms
 */
export const sleep = (ms: number): Promise<void> => new Promise((r) => {
    setTimeout(r, ms);
});