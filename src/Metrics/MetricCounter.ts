import {Metric, MetricLabels} from './Metric.js';

/**
 * Monotonic counter with labels
 */
export class MetricCounter extends Metric {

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
        return 'counter';
    }

    /**
     * Add to the counter
     * @param {MetricLabels} [labels]
     * @param {number} [value]
     */
    public inc(labels: MetricLabels = {}, value: number = 1): void {
        const key = Metric.key(labels);

        this._values.set(key, (this._values.get(key) ?? 0) + value);
    }

    /**
     * Current value (tests)
     * @param {MetricLabels} [labels]
     * @return {number}
     */
    public get(labels: MetricLabels = {}): number {
        return this._values.get(Metric.key(labels)) ?? 0;
    }

    /**
     * Sample lines
     * @return {string[]}
     */
    /**
     * Summed up over the workers of a cluster
     * @return {boolean}
     */
    public override isCumulative(): boolean {
        return true;
    }

    /**
     * @return {[string, number][]}
     */
    public override export(): unknown {
        return [...this._values.entries()];
    }

    /**
     * @param {unknown} data [label key, value][]
     */
    public override merge(data: unknown): void {
        for (const entry of Array.isArray(data) ? data : []) {
            if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number') {
                this._values.set(entry[0], (this._values.get(entry[0]) ?? 0) + entry[1]);
            }
        }
    }

    /**
     * Drop all values
     */
    public override reset(): void {
        this._values.clear();
    }

    public samples(): string[] {
        return [...this._values.entries()].map(([key, value]) => Metric.line(this.name, key, value));
    }

}