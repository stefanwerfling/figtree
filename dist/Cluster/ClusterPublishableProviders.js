import { Logger } from '../Logger/Logger.js';
import { BaseProviders } from '../Provider/BaseProviders.js';
import { ClusterPublishableProviderType } from './ClusterPublishableProviderType.js';
export class ClusterPublishableProviders extends BaseProviders {
    constructor() {
        super(ClusterPublishableProviderType);
    }
    async getProvidersPublishables() {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async (provider) => {
            try {
                return await provider.getPublishables();
            }
            catch (err) {
                Logger.getLogger().warn('ClusterPublishableProviders::getProvidersPublishables: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));
        return lists.flat();
    }
}
//# sourceMappingURL=ClusterPublishableProviders.js.map