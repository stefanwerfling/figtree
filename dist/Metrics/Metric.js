export class Metric {
    name;
    help;
    constructor(name, help) {
        this.name = name;
        this.help = help;
    }
    isCumulative() {
        return false;
    }
    export() {
        return null;
    }
    merge(_data) {
    }
    reset() {
    }
    render() {
        return [`# HELP ${this.name} ${this.help.replace(/\\/gu, '\\\\').replace(/\n/gu, '\\n')}`, `# TYPE ${this.name} ${this.type()}`, ...this.samples()].join('\n');
    }
    static key(labels) {
        return Object.keys(labels).sort().map((k) => `${k}="${Metric.escape(labels[k])}"`).join(',');
    }
    static escape(value) {
        return value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"').replace(/\n/gu, '\\n');
    }
    static line(name, key, value) {
        return `${name}${key === '' ? '' : `{${key}}`} ${Metric.format(value)}`;
    }
    static format(value) {
        if (Number.isFinite(value)) {
            return String(value);
        }
        if (Number.isNaN(value)) {
            return 'NaN';
        }
        return value > 0 ? '+Inf' : '-Inf';
    }
}
//# sourceMappingURL=Metric.js.map