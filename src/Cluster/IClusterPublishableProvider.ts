import {ProviderEntry} from 'figtree-schemas';
import {IProvider} from '../Provider/IProvider.js';
import {ClusterPublishable} from './ClusterPublishable.js';

/**
 * Interface for a cluster publishable provider — a plugin sharing its own
 * state snapshots (queue depth, connection pool, cache stats, ...) through the
 * host's `ClusterRegistry` heartbeat.
 *
 * Only used when the host runs with a `ClusterRegistry`; without one the
 * provider is ignored. `BackendApp` registers the publishables after all
 * services started, before the first heartbeat. A namespace that is already
 * registered (e.g. `service-manager`) is skipped, because the namespace is
 * part of the store key and would overwrite the other entry.
 */
export interface IClusterPublishableProvider extends IProvider<ProviderEntry> {

    /**
     * Return the publishables to register. May be sync or async.
     * @return {ClusterPublishable[]}
     */
    getPublishables(): ClusterPublishable[] | Promise<ClusterPublishable[]>;

}