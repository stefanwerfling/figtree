import { ProviderEntry } from 'figtree-schemas';
import TransportStream from 'winston-transport';
import { IProvider } from '../Provider/IProvider.js';
export interface ILoggerTransportProvider extends IProvider<ProviderEntry> {
    getTransports(): TransportStream[] | Promise<TransportStream[]>;
}
