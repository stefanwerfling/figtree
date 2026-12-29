import { ConfigDbOptionsMySql, ServiceImportance } from 'figtree-schemas';
import type { DataSourceOptions } from 'typeorm';
import { DBEntityContributions } from './MariaDBService/DBEntityProviders.js';
import { DBLoaderType } from './MariaDBService/DBLoader.js';
import { ServiceAbstract } from '../../Service/ServiceAbstract.js';
import { DBSetupHook } from './MariaDBService/DBSetupHook.js';
export type MariaDBServiceBaseline = {
    legacyTable: string;
    migrationName: string;
    timestamp: number;
};
export type MariaDBServiceOptions = {
    migrationsRun?: boolean;
    synchronize?: boolean;
    baseline?: MariaDBServiceBaseline;
    clusterLock?: boolean;
    clusterLockMaxWaitMs?: number;
    charset?: string;
};
export declare class MariaDBService extends ServiceAbstract {
    static NAME: string;
    static readonly CLUSTER_LOCK_MAX_WAIT_MS: number;
    static readonly DEFAULT_CHARSET = "utf8mb4_unicode_ci";
    protected readonly _importance: ServiceImportance;
    protected _loader: DBLoaderType;
    protected _setupHooks: DBSetupHook[];
    protected _options: MariaDBServiceOptions;
    constructor(loader: DBLoaderType, serviceName?: string, serviceDependencies?: string[], options?: MariaDBServiceOptions, setupHooks?: DBSetupHook[]);
    registerSetupHook(hook: DBSetupHook): void;
    protected _runSetupHooks(hooks?: DBSetupHook[]): Promise<void>;
    protected _getDataSourceOptions(mysql: ConfigDbOptionsMySql, entities: DataSourceOptions['entities'], migrations: DataSourceOptions['migrations']): DataSourceOptions;
    protected _setupDatabase(mysql: ConfigDbOptionsMySql): Promise<void>;
    protected _getPluginContributions(): Promise<DBEntityContributions>;
    protected _mergeSetupHooks(pluginHooks: DBSetupHook[]): DBSetupHook[];
    start(): Promise<void>;
    healthCheck(): Promise<boolean>;
    stop(): Promise<void>;
}
