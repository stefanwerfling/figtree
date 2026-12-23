import {ClusterEvents} from '../Cluster/ClusterEvents.js';
import {ClusterRpc} from '../Cluster/ClusterRpc.js';
import {Metric} from './Metric.js';

/**
 * Collector that sets gauges right before a render
 */
export type MetricCollector = () => void | Promise<void>;

/**
 * A set of metrics rendered as one Prometheus text page (exposition format 0.0.4). In a cluster `render()` sums up
 * the cumulative metrics (counters, histograms) of every worker through `ClusterRpc.gather`; gauges are the values
 * of the rendering worker (set them in a collector). Call `enableCluster()` on every worker.
 *
 * @example
 *   const metrics = new MetricRegistry('app');
 *   const requests = metrics.add(new MetricCounter('app_http_requests_total', 'HTTP requests'));
 *   const memory = metrics.add(new MetricGauge('app_memory_bytes', 'RSS'));
 *   metrics.onCollect(() => memory.set(process.memoryUsage().rss));
 *   await metrics.enableCluster();
 *   res.type('text/plain; version=0.0.4').send(await metrics.render());
 */
export class MetricRegistry {

    /**
     * Name of the registry (part of the gather call name)
     * @private
     */
    private readonly _name: string;

    /**
     * Metrics in render order
     * @private
     */
    private readonly _metrics: Metric[] = [];

    /**
     * Collectors
     * @private
     */
    private readonly _collectors: MetricCollector[] = [];

    /**
     * Wait for the answers of the other workers (ms)
     * @private
     */
    private readonly _gatherWaitMs: number;

    /**
     * Constructor
     * @param {string} name
     * @param {number} gatherWaitMs
     */
    public constructor(name: string = 'default', gatherWaitMs: number = ClusterRpc.GATHER_WAIT_MS) {
        this._name = name;
        this._gatherWaitMs = gatherWaitMs;
    }

    /**
     * Add a metric (rendered in the order of adding)
     * @param {T} metric
     * @return {T}
     * @template T
     */
    public add<T extends Metric>(metric: T): T {
        if (this._metrics.some((m) => m.name === metric.name)) {
            throw new Error(`MetricRegistry(${this._name}): metric ${metric.name} added twice`);
        }

        this._metrics.push(metric);

        return metric;
    }

    /**
     * Run a collector before every render
     * @param {MetricCollector} collector
     */
    public onCollect(collector: MetricCollector): void {
        this._collectors.push(collector);
    }

    /**
     * Metrics of the registry
     * @return {Metric[]}
     */
    public getMetrics(): Metric[] {
        return [...this._metrics];
    }

    /**
     * Answer the gather of other workers with the cumulative values of this one (call on every worker)
     */
    public async enableCluster(): Promise<void> {
        await ClusterRpc.exposeAll(this._gatherName(), async() => this.exportCumulative());
    }

    /**
     * Cumulative values of this process by metric name (JSON)
     * @return {Record<string, unknown>}
     */
    public exportCumulative(): Record<string, unknown> {
        return Object.fromEntries(this._cumulative().map((m) => [m.name, m.export()]));
    }

    /**
     * Render the page: collectors, then (in a cluster) the cumulative values of all workers summed up
     * @return {string}
     */
    public async render(): Promise<string> {
        for (const collector of this._collectors) {
            // eslint-disable-next-line no-await-in-loop -- collectors may depend on each other's order
            await collector();
        }

        const parts = ClusterEvents.isCluster() ?
            await ClusterRpc.gather<Record<string, unknown>>(this._gatherName(), {}, this._gatherWaitMs).catch(() => []) :
            [];

        // from here on synchronous: the own values are swapped for the sums only while rendering
        const cumulative = this._cumulative();
        const own = cumulative.map((m) => m.export());

        if (parts.length > 0) {
            for (const m of cumulative) {
                m.reset();

                for (const part of parts) {
                    m.merge(part[m.name]);
                }
            }
        }

        const text = `${this._metrics.map((m) => m.render()).join('\n')}\n`;

        if (parts.length > 0) {
            cumulative.forEach((m, i) => {
                m.reset();
                m.merge(own[i]);
            });
        }

        return text;
    }

    /**
     * Cumulative metrics
     * @return {Metric[]}
     * @private
     */
    private _cumulative(): Metric[] {
        return this._metrics.filter((m) => m.isCumulative());
    }

    /**
     * Name of the gather call
     * @return {string}
     * @private
     */
    private _gatherName(): string {
        return `metrics:${this._name}`;
    }

}