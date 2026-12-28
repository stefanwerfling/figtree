import { Logger } from '../../Logger/Logger.js';
import { BaseProviders } from '../../Provider/BaseProviders.js';
import { CliCommandProviderType } from './CliCommandProviderType.js';
export class CliCommandProviders extends BaseProviders {
    constructor() {
        super(CliCommandProviderType);
    }
    async getProvidersCommands() {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async (provider) => {
            try {
                return await provider.getCommands();
            }
            catch (err) {
                Logger.getLogger().warn('CliCommandProviders::getProvidersCommands: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));
        return lists.flat();
    }
}
//# sourceMappingURL=CliCommandProviders.js.map