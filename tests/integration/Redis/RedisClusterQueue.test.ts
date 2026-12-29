import {randomUUID} from 'crypto';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {RedisClusterQueue} from '../../../src/Cluster/RedisClusterQueue.js';
import {RedisClient} from '../../../src/Db/RedisDb/RedisClient.js';
import {CONTRACT_QUEUE_OPTIONS, clusterQueueContract} from '../../helpers/clusterQueueContract.js';
import {connectTestClient, SKIP_REDIS, testNamespace, waitFor} from '../../helpers/redis.js';

describe.skipIf(SKIP_REDIS)('RedisClusterQueue against a real Redis', () => {

    const namespace = testNamespace('queue');
    const queues: RedisClusterQueue[] = [];
    let hostA: RedisClient;
    let hostB: RedisClient;

    const create = async(client?: RedisClient, name: string = randomUUID().slice(0, 8)): Promise<RedisClusterQueue> => {
        const queue = new RedisClusterQueue(client ?? hostA, name, {...CONTRACT_QUEUE_OPTIONS, namespace: namespace});

        queues.push(queue);

        return queue;
    };

    beforeAll(async() => {
        hostA = await connectTestClient();
        hostB = await connectTestClient();
    });

    afterAll(async() => {
        await Promise.all(queues.map(async(q) => q.purge().catch(() => undefined)));
        await Promise.all([hostA.disconnect(), hostB.disconnect()]);
    });

    clusterQueueContract(async() => create());

    it('shares one queue between hosts', async() => {
        const onA = await create(hostA, 'shared');
        const onB = await create(hostB, 'shared');
        const by: string[] = [];

        await Promise.all(Array.from({length: 10}, async(_, i) => onA.enqueue(i)));

        const a = await onA.consume(async() => {
            by.push('a');
        }, {blockMs: 30});
        const b = await onB.consume(async() => {
            by.push('b');
        }, {blockMs: 30});

        await waitFor(() => by.length === 10, 3000);
        await Promise.all([a.stop(), b.stop()]);

        expect(by).toHaveLength(10);
        expect(await onB.stats()).toMatchObject({ready: 0, pending: 0});
    });

    it('redelivers the message of a crashed consumer after visibilityMs', async() => {
        const queue = await create();
        const id = await queue.enqueue({job: 'x'});
        const key = `${namespace}:queue:{${queue.getName()}}:n`;

        // a consumer takes the message and dies without ack
        await queue.stats();
        await hostB.getClient().xReadGroup('workers', 'crashed', [{key: key, id: '>'}], {COUNT: 1});
        expect(await queue.stats()).toMatchObject({ready: 0, pending: 1});

        const seen: {id: string; attempt: number;}[] = [];
        const t0 = Date.now();
        const consumer = await queue.consume(async(m) => {
            seen.push({id: m.id, attempt: m.attempt});
        }, {blockMs: 30});

        await waitFor(() => seen.length === 1, 3000);
        await consumer.stop();

        expect(seen).toEqual([{id: id, attempt: 2}]);
        expect(Date.now() - t0).toBeGreaterThanOrEqual(350);
        expect(await queue.stats()).toEqual({ready: 0, delayed: 0, pending: 0, dead: 0});
    });

    it('renews running messages, so long handlers are not redelivered', async() => {
        const queue = await create();
        const runs: number[] = [];

        await queue.enqueue('slow');

        const consumers = await Promise.all([hostA, hostB].map(async(client) => (await create(client, queue.getName())).consume(async(m) => {
            runs.push(m.attempt);
            await new Promise((r) => {
                setTimeout(r, 1200);
            });
        }, {blockMs: 30})));

        await waitFor(() => runs.length === 1, 2000);
        await Promise.all(consumers.map(async(c) => c.stop()));

        expect(runs).toEqual([1]);
    });
});