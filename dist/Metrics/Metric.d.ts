export type MetricLabels = Record<string, string>;
export declare abstract class Metric {
    readonly name: string;
    readonly help: string;
    protected constructor(name: string, help: string);
    abstract type(): string;
    abstract samples(): string[];
    isCumulative(): boolean;
    export(): unknown;
    merge(_data: unknown): void;
    reset(): void;
    render(): string;
    static key(labels: MetricLabels): string;
    static escape(value: string): string;
    static line(name: string, key: string, value: number): string;
    static format(value: number): string;
}
