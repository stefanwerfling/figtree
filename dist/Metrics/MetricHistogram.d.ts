import { Metric, MetricLabels } from './Metric.js';
export declare class MetricHistogram extends Metric {
    private readonly _bounds;
    private readonly _series;
    constructor(name: string, help: string, bounds: number[]);
    type(): string;
    observe(value: number, labels?: MetricLabels): void;
    isCumulative(): boolean;
    export(): unknown;
    merge(data: unknown): void;
    reset(): void;
    samples(): string[];
}
