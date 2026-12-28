import {ProviderEntry} from 'figtree-schemas';
import {MixedList} from 'typeorm';
import {Logger} from '../../../Logger/Logger.js';
import {BaseProviders} from '../../../Provider/BaseProviders.js';
import {DBEntityProviderType, DEFAULT_DB_ENTITY_TARGET} from './DBEntityProviderType.js';
import {DBSetupHook} from './DBSetupHook.js';
import {DBEntityItem, DBMigrationItem, IDBEntityProvider} from './IDBEntityProvider.js';

/**
 * Merged contributions of all DB entity providers for one database service.
 */
export type DBEntityContributions = {
    entities: DBEntityItem[];
    migrations: DBMigrationItem[];
    setupHooks: DBSetupHook[];
};

/**
 * Convert a TypeORM MixedList (array or name → item map) to an array.
 * @param {MixedList<T>|undefined} list
 * @return {T[]}
 */
export const mixedListToArray = <T>(list: MixedList<T> | undefined): T[] => {
    if (list === undefined) {
        return [];
    }

    return Array.isArray(list) ? list : Object.values(list);
};

/**
 * Collects entities, migrations and setup hooks from all loaded plugins.
 */
export class DBEntityProviders extends BaseProviders<ProviderEntry, IDBEntityProvider> {

    public constructor() {
        super(DBEntityProviderType);
    }

    /**
     * Return the contributions of every provider that targets the given
     * service, in provider registration order. A provider that throws is
     * logged and skipped, so one broken plugin does not keep the database from
     * starting.
     * @param {string} serviceName
     * @return {DBEntityContributions}
     */
    public async getContributions(serviceName: string): Promise<DBEntityContributions> {
        const result: DBEntityContributions = {entities: [], migrations: [], setupHooks: []};
        const providers = (await this.getProviders()).filter(
            (p) => (p.getTargetService?.() ?? DEFAULT_DB_ENTITY_TARGET) === serviceName
        );

        const lists = await Promise.all(providers.map(async(provider) => {
            try {
                const [entities, migrations, setupHooks] = await Promise.all([
                    provider.getEntities(),
                    provider.getMigrations?.(),
                    provider.getSetupHooks?.()
                ]);

                return {
                    entities: mixedListToArray(entities),
                    migrations: mixedListToArray(migrations),
                    setupHooks: setupHooks ?? []
                };
            } catch (err) {
                Logger.getLogger().warn(
                    'DBEntityProviders::getContributions: skipping provider "%s" of service "%s"',
                    provider.getName(),
                    serviceName,
                    err
                );

                return null;
            }
        }));

        for (const list of lists) {
            if (list !== null) {
                result.entities.push(...list.entities);
                result.migrations.push(...list.migrations);
                result.setupHooks.push(...list.setupHooks);
            }
        }

        return result;
    }

}