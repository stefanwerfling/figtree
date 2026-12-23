import { Metric } from './Metric.js';
export class MetricGauge extends Metric {
    _values = new Map();
    constructor(name, help) {
        super(name, help);
    }
    type() {
        return 'gauge';
    }
    set(value, labels = {}) {
        this._values.set(Metric.key(labels), value);
    }
    samples() {
        return [...this._values.entries()].map(([key, value]) => Metric.line(this.name, key, value));
    }
}
//# sourceMappingURL=MetricGauge.js.map