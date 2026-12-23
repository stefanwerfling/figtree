import { ServiceAbstract } from '../../Service/ServiceAbstract.js';
export declare class DBBatchWriteService extends ServiceAbstract {
    static NAME: string;
    static readonly DEFAULT_FLUSH_EVERY_MS = 1000;
    private readonly _flushEveryMs;
    private _timer;
    constructor(flushEveryMs?: number, serviceDependencies?: string[]);
    start(): Promise<void>;
    stop(): Promise<void>;
}
