import {ProviderEntry} from 'figtree-schemas';
import {Logger} from '../../../Logger/Logger.js';
import {BaseProviders} from '../../../Provider/BaseProviders.js';
import {ISwaggerExtensionProvider, SwaggerExtension} from './ISwaggerExtensionProvider.js';
import {SwaggerExtensionProviderType} from './SwaggerExtensionProviderType.js';

/**
 * Collects OpenAPI additions from all loaded plugins.
 */
export class SwaggerExtensionProviders extends BaseProviders<ProviderEntry, ISwaggerExtensionProvider> {

    public constructor() {
        super(SwaggerExtensionProviderType);
    }

    /**
     * Return the extensions of every registered provider, in provider
     * registration order. A provider that throws is logged and skipped.
     * @return {SwaggerExtension[]}
     */
    public async getProvidersExtensions(): Promise<SwaggerExtension[]> {
        const providers = await this.getProviders();
        const list = await Promise.all(providers.map(async(provider) => {
            try {
                return await provider.getSwaggerExtension();
            } catch (err) {
                Logger.getLogger().warn('SwaggerExtensionProviders::getProvidersExtensions: skipping provider "%s"', provider.getName(), err);
                return null;
            }
        }));

        return list.filter((extension): extension is SwaggerExtension => extension !== null);
    }

}