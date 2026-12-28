import { Logger } from '../Logger/Logger.js';
import { BaseProviders } from '../Provider/BaseProviders.js';
import { HealthCheckProviderType } from './HealthCheckProviderType.js';
export class HealthCheckProviders extends BaseProviders {
    constructor() {
        super(HealthCheckProviderType);
    }
    async getProvidersChecks() {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async (provider) => {
            try {
                return await provider.getHealthChecks();
            }
            catch (err) {
                Logger.getLogger().warn('HealthCheckProviders::getProvidersChecks: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));
        return lists.flat();
    }
}
//# sourceMappingURL=HealthCheckProviders.js.map