import {afterEach, describe, expect, it} from 'vitest';
import {ClusterEvents} from '../../../src/Cluster/ClusterEvents.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {ClusterRpc} from '../../../src/Cluster/ClusterRpc.js';
import {MetricCounter} from '../../../src/Metrics/MetricCounter.js';
import {MetricGauge} from '../../../src/Metrics/MetricGauge.js';
import {MetricHistogram} from '../../../src/Metrics/MetricHistogram.js';
import {MetricRegistry} from '../../../src/Metrics/MetricRegistry.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

describe('Metrics', () => {

    afterEach(() => {
        ClusterRpc.reset();
        ClusterEvents.reset();
        (ClusterRegistry as any)._instance = null;
    });

    it('renders counters, gauges and histograms in the text format', async() => {
        const registry = new MetricRegistry('t1');
        const c = registry.add(new MetricCounter('t_requests_total', 'Requests'));
        const g = registry.add(new MetricGauge('t_up', 'Up'));
        const h = registry.add(new MetricHistogram('t_seconds', 'Duration', [0.1, 1]));

        c.inc({method: 'GET'});
        c.inc({method: 'GET'}, 2);
        registry.onCollect(() => g.set(1));
        h.observe(0.05);
        h.observe(0.5);

        const text = await registry.render();

        expect(text).toContain('# TYPE t_requests_total counter');
        expect(text).toContain('t_requests_total{method="GET"} 3');
        expect(text).toContain('t_up 1');
        expect(text).toContain('t_seconds_bucket{le="0.1"} 1');
        expect(text).toContain('t_seconds_bucket{le="1"} 2');
        expect(text).toContain('t_seconds_bucket{le="+Inf"} 2');
        expect(text).toContain('t_seconds_count 2');
    });

    it('escapes label values', () => {
        const c = new MetricCounter('t_esc_total', 'x');

        c.inc({path: 'a"b\\c'});

        expect(c.samples()).toEqual(['t_esc_total{path="a\\"b\\\\c"} 1']);
    });

    it('rejects a metric added twice', () => {
        const registry = new MetricRegistry('t2');

        registry.add(new MetricCounter('t_dup_total', 'x'));
        expect(() => registry.add(new MetricCounter('t_dup_total', 'x'))).toThrow(/added twice/u);
    });

    it('sums the cumulative metrics of all workers and keeps its own values', async() => {
        const store = new IPCSharedStore();
        await store.init();
        ClusterRegistry.initialize(store);
        await ClusterEvents.start();

        const registry = new MetricRegistry('t3', 30);
        const c = registry.add(new MetricCounter('t_sum_total', 'x'));
        const g = registry.add(new MetricGauge('t_gauge', 'x'));

        c.inc({}, 5);
        g.set(9);
        await registry.enableCluster();

        // a second worker answering the gather
        await ClusterEvents.on('gather:metrics:t3', async(m: any) => {
            await ClusterEvents.emit(ClusterRpc.REPLY, {id: m.id, to: m.from, ok: true, result: {t_sum_total: [['', 7]]}});
        });

        const text = await registry.render();

        expect(text).toContain('t_sum_total 12');
        expect(text).toContain('t_gauge 9');
        expect(c.get()).toBe(5);
    });

});