export declare class ClusterWindowCounter {
    static readonly PRUNE_ABOVE = 10000;
    private readonly _local;
    private readonly _prefix;
    private readonly _windowMs;
    constructor(prefix: string, windowMs: number);
    count(key: string): Promise<number>;
    add(key: string): Promise<number>;
    reset(key: string): Promise<void>;
    private _prune;
}
