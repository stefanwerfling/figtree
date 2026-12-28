import { ProviderEntry } from 'figtree-schemas';
import { MixedList } from 'typeorm';
import { BaseProviders } from '../../../Provider/BaseProviders.js';
import { DBSetupHook } from './DBSetupHook.js';
import { DBEntityItem, DBMigrationItem, IDBEntityProvider } from './IDBEntityProvider.js';
export type DBEntityContributions = {
    entities: DBEntityItem[];
    migrations: DBMigrationItem[];
    setupHooks: DBSetupHook[];
};
export declare const mixedListToArray: <T>(list: MixedList<T> | undefined) => T[];
export declare class DBEntityProviders extends BaseProviders<ProviderEntry, IDBEntityProvider> {
    constructor();
    getContributions(serviceName: string): Promise<DBEntityContributions>;
}
