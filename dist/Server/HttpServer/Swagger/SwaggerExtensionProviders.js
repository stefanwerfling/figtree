import { Logger } from '../../../Logger/Logger.js';
import { BaseProviders } from '../../../Provider/BaseProviders.js';
import { SwaggerExtensionProviderType } from './SwaggerExtensionProviderType.js';
export class SwaggerExtensionProviders extends BaseProviders {
    constructor() {
        super(SwaggerExtensionProviderType);
    }
    async getProvidersExtensions() {
        const providers = await this.getProviders();
        const list = await Promise.all(providers.map(async (provider) => {
            try {
                return await provider.getSwaggerExtension();
            }
            catch (err) {
                Logger.getLogger().warn('SwaggerExtensionProviders::getProvidersExtensions: skipping provider "%s"', provider.getName(), err);
                return null;
            }
        }));
        return list.filter((extension) => extension !== null);
    }
}
//# sourceMappingURL=SwaggerExtensionProviders.js.map