import { ObjectLiteral, Repository } from 'typeorm';
export declare class DBBatchInserter<T extends ObjectLiteral> {
    static readonly DEFAULT_CHUNK = 500;
    static readonly DEFAULT_MAX_PENDING = 50000;
    private static _all;
    static flushAll(): Promise<void>;
    private readonly _name;
    private readonly _repository;
    private readonly _chunk;
    private readonly _maxPending;
    private _pending;
    private _flushing;
    private _dropped;
    constructor(name: string, repository: () => Promise<Repository<T>>, options?: {
        chunk?: number;
        maxPending?: number;
    });
    add(row: T): void;
    pending(): number;
    dropped(): number;
    flush(): Promise<void>;
    private _write;
}
