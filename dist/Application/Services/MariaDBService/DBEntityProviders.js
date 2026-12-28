import { Logger } from '../../../Logger/Logger.js';
import { BaseProviders } from '../../../Provider/BaseProviders.js';
import { DBEntityProviderType, DEFAULT_DB_ENTITY_TARGET } from './DBEntityProviderType.js';
export const mixedListToArray = (list) => {
    if (list === undefined) {
        return [];
    }
    return Array.isArray(list) ? list : Object.values(list);
};
export class DBEntityProviders extends BaseProviders {
    constructor() {
        super(DBEntityProviderType);
    }
    async getContributions(serviceName) {
        const result = { entities: [], migrations: [], setupHooks: [] };
        const providers = (await this.getProviders()).filter((p) => (p.getTargetService?.() ?? DEFAULT_DB_ENTITY_TARGET) === serviceName);
        const lists = await Promise.all(providers.map(async (provider) => {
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
            }
            catch (err) {
                Logger.getLogger().warn('DBEntityProviders::getContributions: skipping provider "%s" of service "%s"', provider.getName(), serviceName, err);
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
//# sourceMappingURL=DBEntityProviders.js.map