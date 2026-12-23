import { Metric } from './Metric.js';
export type MetricCollector = () => void | Promise<void>;
export declare class MetricRegistry {
    private readonly _name;
    private readonly _metrics;
    private readonly _collectors;
    private readonly _gatherWaitMs;
    constructor(name?: string, gatherWaitMs?: number);
    add<T extends Metric>(metric: T): T;
    onCollect(collector: MetricCollector): void;
    getMetrics(): Metric[];
    enableCluster(): Promise<void>;
    exportCumulative(): Record<string, unknown>;
    render(): Promise<string>;
    private _cumulative;
    private _gatherName;
}
