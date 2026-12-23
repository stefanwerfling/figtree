import { RedisClientType } from 'redis';
import { RedisChannel } from './RedisChannel.js';
export type RedisClientOptions = {
    url: string;
    password?: string;
};
export type FunChannelCallback = (message: string) => Promise<void>;
export declare class RedisClient {
    protected static _instance: RedisClient | null;
    static getInstance(options?: RedisClientOptions): RedisClient;
    static hasInstance(): boolean;
    protected _client: RedisClientType;
    getClient(): RedisClientType;
    protected _options: RedisClientOptions;
    protected _isConnect: boolean;
    constructor(options: RedisClientOptions);
    duplicate(): Promise<RedisClient>;
    subscribe(channel: string, callback: FunChannelCallback): Promise<void>;
    unsubscribe(channel: string): Promise<void>;
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    protected _registerChannel(channel: string, callback: FunChannelCallback): Promise<void>;
    registerChannels(channels: RedisChannel<any>[]): Promise<void>;
    sendChannel(channel: string, data: string): Promise<void>;
    isConnected(): boolean;
    protected _buildKey(key: string, namespace?: string): string;
    get<T = any>(key: string, namespace?: string): Promise<T | null>;
    set<T = any>(key: string, value: T, namespace?: string, ttlMs?: number): Promise<void>;
    setIfAbsent<T = any>(key: string, value: T, namespace?: string, ttlMs?: number): Promise<boolean>;
    compareAndSet<T = any>(key: string, expected: T, next: T, namespace?: string, ttlMs?: number): Promise<boolean>;
    deleteIfEqual<T = any>(key: string, expected: T, namespace?: string): Promise<boolean>;
    increment(key: string, windowMs: number, namespace?: string): Promise<{
        count: number;
        ttlMs: number;
    }>;
    decrement(key: string, namespace?: string): Promise<void>;
    time(): Promise<number>;
    scanKeys(pattern: string): Promise<string[]>;
    delete(key: string, namespace?: string): Promise<void>;
    unlink(key: string, namespace?: string): Promise<void>;
    has(key: string, namespace?: string): Promise<boolean>;
    clearAll(): Promise<void>;
    clearNamespace(namespace: string): Promise<void>;
}
