import { ClusterEvents } from '../Cluster/ClusterEvents.js';
import { ClusterRpc } from '../Cluster/ClusterRpc.js';
export class MetricRegistry {
    _name;
    _metrics = [];
    _collectors = [];
    _gatherWaitMs;
    constructor(name = 'default', gatherWaitMs = ClusterRpc.GATHER_WAIT_MS) {
        this._name = name;
        this._gatherWaitMs = gatherWaitMs;
    }
    add(metric) {
        if (this._metrics.some((m) => m.name === metric.name)) {
            throw new Error(`MetricRegistry(${this._name}): metric ${metric.name} added twice`);
        }
        this._metrics.push(metric);
        return metric;
    }
    onCollect(collector) {
        this._collectors.push(collector);
    }
    getMetrics() {
        return [...this._metrics];
    }
    async enableCluster() {
        await ClusterRpc.exposeAll(this._gatherName(), async () => this.exportCumulative());
    }
    exportCumulative() {
        return Object.fromEntries(this._cumulative().map((m) => [m.name, m.export()]));
    }
    async render() {
        for (const collector of this._collectors) {
            await collector();
        }
        const parts = ClusterEvents.isCluster() ?
            await ClusterRpc.gather(this._gatherName(), {}, this._gatherWaitMs).catch(() => []) :
            [];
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
    _cumulative() {
        return this._metrics.filter((m) => m.isCumulative());
    }
    _gatherName() {
        return `metrics:${this._name}`;
    }
}
//# sourceMappingURL=MetricRegistry.js.map