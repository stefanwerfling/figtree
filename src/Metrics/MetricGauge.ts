import {Metric, MetricLabels} from './Metric.js';

/**
 * Gauge with labels, set by collectors before each scrape
 */
export class MetricGauge extends Metric {

    private readonly _values = new Map<string, number>();

    /**
     * Constructor
     * @param {string} name
     * @param {string} help
     */
    public constructor(name: string, help: string) {
        super(name, help);
    }

    /**
     * Type
     * @return {string}
     */
    public type(): string {
        return 'gauge';
    }

    /**
     * Set a value
     * @param {number} value
     * @param {MetricLabels} [labels]
     */
    public set(value: number, labels: MetricLabels = {}): void {
        this._values.set(Metric.key(labels), value);
    }

    /**
     * Sample lines
     * @return {string[]}
     */
    public samples(): string[] {
        return [...this._values.entries()].map(([key, value]) => Metric.line(this.name, key, value));
    }

}