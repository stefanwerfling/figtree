import { Metric, MetricLabels } from './Metric.js';
export declare class MetricCounter extends Metric {
    private readonly _values;
    constructor(name: string, help: string);
    type(): string;
    inc(labels?: MetricLabels, value?: number): void;
    get(labels?: MetricLabels): number;
    isCumulative(): boolean;
    export(): unknown;
    merge(data: unknown): void;
    reset(): void;
    samples(): string[];
}
