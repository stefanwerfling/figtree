import {ProviderEntry} from 'figtree-schemas';
import {Logger} from '../Logger/Logger.js';
import {BaseProviders} from '../Provider/BaseProviders.js';
import {ClusterPublishable} from './ClusterPublishable.js';
import {ClusterPublishableProviderType} from './ClusterPublishableProviderType.js';
import {IClusterPublishableProvider} from './IClusterPublishableProvider.js';

/**
 * Collects cluster publishables from all loaded plugins.
 */
export class ClusterPublishableProviders extends BaseProviders<ProviderEntry, IClusterPublishableProvider> {

    public constructor() {
        super(ClusterPublishableProviderType);
    }

    /**
     * Return the flattened list of publishables of every registered provider,
     * in provider registration order. A provider that throws is logged and
     * skipped.
     * @return {ClusterPublishable[]}
     */
    public async getProvidersPublishables(): Promise<ClusterPublishable[]> {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async(provider) => {
            try {
                return await provider.getPublishables();
            } catch (err) {
                Logger.getLogger().warn(
                    'ClusterPublishableProviders::getProvidersPublishables: skipping provider "%s"',
                    provider.getName(),
                    err
                );
                return [];
            }
        }));

        return lists.flat();
    }

}