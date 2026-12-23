import { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { SharedStore } from '../../SharedStore/SharedStore.js';
export type SharedStoreRateLimitStoreOptions = {
    prefix: string;
    sharedStore?: SharedStore;
};
export declare class SharedStoreRateLimitStore implements Store {
    readonly prefix: string;
    readonly localKeys = false;
    private readonly _explicitStore;
    private _windowMs;
    private _options;
    private _memoryStore;
    constructor(options: SharedStoreRateLimitStoreOptions);
    init(options: Options): void;
    increment(key: string): Promise<ClientRateLimitInfo>;
    decrement(key: string): Promise<void>;
    resetKey(key: string): Promise<void>;
    shutdown(): void;
    isShared(): boolean;
    private _sharedStore;
    private _memory;
    private _key;
}
