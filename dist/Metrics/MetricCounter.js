import { Metric } from './Metric.js';
export class MetricCounter extends Metric {
    _values = new Map();
    constructor(name, help) {
        super(name, help);
    }
    type() {
        return 'counter';
    }
    inc(labels = {}, value = 1) {
        const key = Metric.key(labels);
        this._values.set(key, (this._values.get(key) ?? 0) + value);
    }
    get(labels = {}) {
        return this._values.get(Metric.key(labels)) ?? 0;
    }
    isCumulative() {
        return true;
    }
    export() {
        return [...this._values.entries()];
    }
    merge(data) {
        for (const entry of Array.isArray(data) ? data : []) {
            if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number') {
                this._values.set(entry[0], (this._values.get(entry[0]) ?? 0) + entry[1]);
            }
        }
    }
    reset() {
        this._values.clear();
    }
    samples() {
        return [...this._values.entries()].map(([key, value]) => Metric.line(this.name, key, value));
    }
}
//# sourceMappingURL=MetricCounter.js.map