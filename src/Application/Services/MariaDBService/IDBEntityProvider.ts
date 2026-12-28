import {ProviderEntry} from 'figtree-schemas';
import {EntitySchema, MixedList} from 'typeorm';
import {IProvider} from '../../../Provider/IProvider.js';
import {DBSetupHook} from './DBSetupHook.js';

/**
 * Class constructor type used by TypeORM for entity / migration classes.
 */
type EntityClass = new (...args: any[]) => any;

/**
 * An entity TypeORM accepts in `DataSourceOptions.entities`.
 */
export type DBEntityItem = EntityClass | string | EntitySchema;

/**
 * A migration TypeORM accepts in `DataSourceOptions.migrations`.
 */
export type DBMigrationItem = EntityClass | string;

/**
 * Interface for a DB entity provider — a plugin contributing TypeORM entities,
 * migrations and setup hooks to a `MariaDBService`.
 *
 * The contributions are merged with the host's `DBLoader` result every time
 * the service sets up its DataSource (start and restart). The plugins must be
 * loaded at that point: `BackendApp` starts every registered `PluginService`
 * before the other services.
 *
 * Migrations run in TypeORM's usual timestamp order together with the host's
 * migrations, so a plugin migration needs a unique class name / timestamp.
 */
export interface IDBEntityProvider extends IProvider<ProviderEntry> {

    /**
     * Entities to add to the DataSource. May be sync or async.
     * @return {MixedList<DBEntityItem>}
     */
    getEntities(): MixedList<DBEntityItem> | Promise<MixedList<DBEntityItem>>;

    /**
     * Migrations to add to the DataSource. May be sync or async.
     * @return {MixedList<DBMigrationItem>|undefined}
     */
    getMigrations?(): MixedList<DBMigrationItem> | undefined | Promise<MixedList<DBMigrationItem> | undefined>;

    /**
     * Setup hooks to run after the host's own hooks. A hook whose id is
     * already used by the host or another plugin is skipped.
     * @return {DBSetupHook[]}
     */
    getSetupHooks?(): DBSetupHook[] | Promise<DBSetupHook[]>;

    /**
     * Name of the `MariaDBService` the contributions belong to, for hosts that
     * run several database services. Defaults to `'mariadb'`.
     * @return {string}
     */
    getTargetService?(): string;

}