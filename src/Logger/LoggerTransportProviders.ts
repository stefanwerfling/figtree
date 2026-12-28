import {ProviderEntry} from 'figtree-schemas';
import TransportStream from 'winston-transport';
import {BaseProviders} from '../Provider/BaseProviders.js';
import {ILoggerTransportProvider} from './ILoggerTransportProvider.js';
import {Logger} from './Logger.js';
import {LoggerTransportProviderType} from './LoggerTransportProviderType.js';

/**
 * Collects winston transports from all loaded plugins.
 */
export class LoggerTransportProviders extends BaseProviders<ProviderEntry, ILoggerTransportProvider> {

    public constructor() {
        super(LoggerTransportProviderType);
    }

    /**
     * Return the flattened list of transports of every registered provider, in
     * provider registration order. A provider that throws is logged and skipped.
     * @return {TransportStream[]}
     */
    public async getProvidersTransports(): Promise<TransportStream[]> {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async(provider) => {
            try {
                return await provider.getTransports();
            } catch (err) {
                Logger.getLogger().warn('LoggerTransportProviders::getProvidersTransports: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));

        return lists.flat();
    }

}