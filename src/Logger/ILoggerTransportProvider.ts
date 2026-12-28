import {ProviderEntry} from 'figtree-schemas';
import TransportStream from 'winston-transport';
import {IProvider} from '../Provider/IProvider.js';

/**
 * Interface for a logger transport provider — a plugin contributing winston
 * transports (Sentry, Loki, Datadog, ...) to the host's logger.
 *
 * The transports are added once the plugins are loaded, so they receive the
 * log entries from that point on, not the ones written during the early
 * startup. They share the host logger's level and format unless the transport
 * sets its own `level` / `format`. On shutdown they are removed and closed
 * after all services have stopped.
 */
export interface ILoggerTransportProvider extends IProvider<ProviderEntry> {

    /**
     * Return the transports to add. May be sync or async.
     * @return {TransportStream[]}
     */
    getTransports(): TransportStream[] | Promise<TransportStream[]>;

}