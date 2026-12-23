import { Metric, MetricLabels } from './Metric.js';
export declare class MetricGauge extends Metric {
    private readonly _values;
    constructor(name: string, help: string);
    type(): string;
    set(value: number, labels?: MetricLabels): void;
    samples(): string[];
}
