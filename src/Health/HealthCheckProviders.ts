import {ProviderEntry} from 'figtree-schemas';
import {Logger} from '../Logger/Logger.js';
import {BaseProviders} from '../Provider/BaseProviders.js';
import {HealthCheckProviderType} from './HealthCheckProviderType.js';
import {HealthCheck, IHealthCheckProvider} from './IHealthCheckProvider.js';

/**
 * Collects health checks from all loaded plugins.
 */
export class HealthCheckProviders extends BaseProviders<ProviderEntry, IHealthCheckProvider> {

    public constructor() {
        super(HealthCheckProviderType);
    }

    /**
     * Return the flattened list of health checks of every registered provider,
     * in provider registration order. A provider that throws is logged and
     * skipped.
     * @return {HealthCheck[]}
     */
    public async getProvidersChecks(): Promise<HealthCheck[]> {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async(provider) => {
            try {
                return await provider.getHealthChecks();
            } catch (err) {
                Logger.getLogger().warn('HealthCheckProviders::getProvidersChecks: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));

        return lists.flat();
    }

}