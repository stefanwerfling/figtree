/**
 * Label values of a sample
 */
export type MetricLabels = Record<string, string>;

/**
 * Base of a Prometheus metric family (text exposition format 0.0.4)
 */
export abstract class Metric {

    public readonly name: string;

    public readonly help: string;

    /**
     * Constructor
     * @param {string} name
     * @param {string} help
     */
    protected constructor(name: string, help: string) {
        this.name = name;
        this.help = help;
    }

    /**
     * counter | gauge | histogram
     * @return {string}
     */
    public abstract type(): string;

    /**
     * Sample lines without HELP/TYPE
     * @return {string[]}
     */
    public abstract samples(): string[];

    /**
     * Summed up over the workers of a cluster (counters, histograms); gauges are values of the rendering process
     * @return {boolean}
     */
    public isCumulative(): boolean {
        return false;
    }

    /**
     * Values for merging across workers (JSON); gauges export nothing, they are set where they are rendered
     * @return {unknown}
     */
    public export(): unknown {
        return null;
    }

    /**
     * Add exported values of another worker
     * @param {unknown} _data
     */
    public merge(_data: unknown): void {
        // gauges: nothing to merge
    }

    /**
     * Drop all values (before merging)
     */
    public reset(): void {
        // gauges: values are set again on every render
    }

    /**
     * Complete text block
     * @return {string}
     */
    public render(): string {
        return [`# HELP ${this.name} ${this.help.replace(/\\/gu, '\\\\').replace(/\n/gu, '\\n')}`, `# TYPE ${this.name} ${this.type()}`, ...this.samples()].join('\n');
    }

    /**
     * Stable key of a label set
     * @param {MetricLabels} labels
     * @return {string}
     */
    public static key(labels: MetricLabels): string {
        return Object.keys(labels).sort().map((k) => `${k}="${Metric.escape(labels[k]!)}"`).join(',');
    }

    /**
     * Escape a label value
     * @param {string} value
     * @return {string}
     */
    public static escape(value: string): string {
        return value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"').replace(/\n/gu, '\\n');
    }

    /**
     * Sample line
     * @param {string} name
     * @param {string} key label key (from key())
     * @param {number} value
     * @return {string}
     */
    public static line(name: string, key: string, value: number): string {
        return `${name}${key === '' ? '' : `{${key}}`} ${Metric.format(value)}`;
    }

    /**
     * Number in exposition format
     * @param {number} value
     * @return {string}
     */
    public static format(value: number): string {
        if (Number.isFinite(value)) {
            return String(value);
        }

        if (Number.isNaN(value)) {
            return 'NaN';
        }

        return value > 0 ? '+Inf' : '-Inf';
    }

}