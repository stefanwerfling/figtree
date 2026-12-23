import { Metric } from './Metric.js';
export class MetricHistogram extends Metric {
    _bounds;
    _series = new Map();
    constructor(name, help, bounds) {
        super(name, help);
        this._bounds = bounds;
    }
    type() {
        return 'histogram';
    }
    observe(value, labels = {}) {
        const key = Metric.key(labels);
        let series = this._series.get(key);
        if (!series) {
            series = { buckets: this._bounds.map(() => 0), sum: 0, count: 0 };
            this._series.set(key, series);
        }
        this._bounds.forEach((bound, i) => {
            if (value <= bound) {
                series.buckets[i]++;
            }
        });
        series.sum += value;
        series.count++;
    }
    isCumulative() {
        return true;
    }
    export() {
        return [...this._series.entries()];
    }
    merge(data) {
        for (const entry of Array.isArray(data) ? data : []) {
            if (!Array.isArray(entry) || typeof entry[0] !== 'string') {
                continue;
            }
            const other = entry[1];
            if (!Array.isArray(other.buckets) || other.buckets.length !== this._bounds.length) {
                continue;
            }
            const series = this._series.get(entry[0]) ?? { buckets: this._bounds.map(() => 0), sum: 0, count: 0 };
            other.buckets.forEach((n, i) => {
                series.buckets[i] += Number(n);
            });
            series.sum += Number(other.sum ?? 0);
            series.count += Number(other.count ?? 0);
            this._series.set(entry[0], series);
        }
    }
    reset() {
        this._series.clear();
    }
    samples() {
        const out = [];
        for (const [key, series] of this._series) {
            const prefix = key === '' ? '' : `${key},`;
            this._bounds.forEach((bound, i) => {
                out.push(Metric.line(`${this.name}_bucket`, `${prefix}le="${bound}"`, series.buckets[i]));
            });
            out.push(Metric.line(`${this.name}_bucket`, `${prefix}le="+Inf"`, series.count));
            out.push(Metric.line(`${this.name}_sum`, key, series.sum));
            out.push(Metric.line(`${this.name}_count`, key, series.count));
        }
        return out;
    }
}
//# sourceMappingURL=MetricHistogram.js.map