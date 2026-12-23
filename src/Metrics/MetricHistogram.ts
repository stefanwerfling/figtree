import {Metric, MetricLabels} from './Metric.js';

/**
 * Histogram state of one label set
 */
type HistogramSeries = {
    buckets: number[];
    sum: number;
    count: number;
};

/**
 * Histogram with fixed buckets
 */
export class MetricHistogram extends Metric {

    private readonly _bounds: number[];

    private readonly _series = new Map<string, HistogramSeries>();

    /**
     * Constructor
     * @param {string} name
     * @param {string} help
     * @param {number[]} bounds upper bounds, ascending
     */
    public constructor(name: string, help: string, bounds: number[]) {
        super(name, help);
        this._bounds = bounds;
    }

    /**
     * Type
     * @return {string}
     */
    public type(): string {
        return 'histogram';
    }

    /**
     * Record an observation
     * @param {number} value
     * @param {MetricLabels} [labels]
     */
    public observe(value: number, labels: MetricLabels = {}): void {
        const key = Metric.key(labels);
        let series = this._series.get(key);

        if (!series) {
            series = {buckets: this._bounds.map(() => 0), sum: 0, count: 0};
            this._series.set(key, series);
        }

        this._bounds.forEach((bound, i) => {
            if (value <= bound) {
                series.buckets[i]!++;
            }
        });

        series.sum += value;
        series.count++;
    }

    /**
     * Sample lines (cumulative buckets)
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
     * @return {[string, HistogramSeries][]}
     */
    public override export(): unknown {
        return [...this._series.entries()];
    }

    /**
     * @param {unknown} data [label key, series][]
     */
    public override merge(data: unknown): void {
        for (const entry of Array.isArray(data) ? data : []) {
            if (!Array.isArray(entry) || typeof entry[0] !== 'string') {
                continue;
            }

            const other = entry[1] as Partial<HistogramSeries>;

            if (!Array.isArray(other.buckets) || other.buckets.length !== this._bounds.length) {
                continue;
            }

            const series = this._series.get(entry[0]) ?? {buckets: this._bounds.map(() => 0), sum: 0, count: 0};

            other.buckets.forEach((n, i) => {
                series.buckets[i]! += Number(n);
            });

            series.sum += Number(other.sum ?? 0);
            series.count += Number(other.count ?? 0);
            this._series.set(entry[0], series);
        }
    }

    /**
     * Drop all values
     */
    public override reset(): void {
        this._series.clear();
    }

    public samples(): string[] {
        const out: string[] = [];

        for (const [key, series] of this._series) {
            const prefix = key === '' ? '' : `${key},`;

            this._bounds.forEach((bound, i) => {
                out.push(Metric.line(`${this.name}_bucket`, `${prefix}le="${bound}"`, series.buckets[i]!));
            });

            out.push(Metric.line(`${this.name}_bucket`, `${prefix}le="+Inf"`, series.count));
            out.push(Metric.line(`${this.name}_sum`, key, series.sum));
            out.push(Metric.line(`${this.name}_count`, key, series.count));
        }

        return out;
    }

}