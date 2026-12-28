import { ProviderEntry } from 'figtree-schemas';
import { EntitySchema, MixedList } from 'typeorm';
import { IProvider } from '../../../Provider/IProvider.js';
import { DBSetupHook } from './DBSetupHook.js';
type EntityClass = new (...args: any[]) => any;
export type DBEntityItem = EntityClass | string | EntitySchema;
export type DBMigrationItem = EntityClass | string;
export interface IDBEntityProvider extends IProvider<ProviderEntry> {
    getEntities(): MixedList<DBEntityItem> | Promise<MixedList<DBEntityItem>>;
    getMigrations?(): MixedList<DBMigrationItem> | undefined | Promise<MixedList<DBMigrationItem> | undefined>;
    getSetupHooks?(): DBSetupHook[] | Promise<DBSetupHook[]>;
    getTargetService?(): string;
}
export {};
