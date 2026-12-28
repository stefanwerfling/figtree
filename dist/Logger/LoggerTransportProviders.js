import { BaseProviders } from '../Provider/BaseProviders.js';
import { Logger } from './Logger.js';
import { LoggerTransportProviderType } from './LoggerTransportProviderType.js';
export class LoggerTransportProviders extends BaseProviders {
    constructor() {
        super(LoggerTransportProviderType);
    }
    async getProvidersTransports() {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async (provider) => {
            try {
                return await provider.getTransports();
            }
            catch (err) {
                Logger.getLogger().warn('LoggerTransportProviders::getProvidersTransports: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));
        return lists.flat();
    }
}
//# sourceMappingURL=LoggerTransportProviders.js.map