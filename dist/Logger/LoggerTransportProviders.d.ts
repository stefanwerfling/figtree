import { ProviderEntry } from 'figtree-schemas';
import TransportStream from 'winston-transport';
import { BaseProviders } from '../Provider/BaseProviders.js';
import { ILoggerTransportProvider } from './ILoggerTransportProvider.js';
export declare class LoggerTransportProviders extends BaseProviders<ProviderEntry, ILoggerTransportProvider> {
    constructor();
    getProvidersTransports(): Promise<TransportStream[]>;
}
