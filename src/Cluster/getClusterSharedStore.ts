import {SharedStore} from '../SharedStore/SharedStore.js';
import {ClusterRegistry} from './ClusterRegistry.js';

/**
 * Return the cluster-wide SharedStore, or `null` when no cluster has been set
 * up (i.e. `setupClusterRegistryFromConfig()` / `ClusterRegistry.initialize()`
 * was not called). Single entry point for cluster-aware subsystems such as the
 * HTTP session store and the rate limiters.
 * @return {SharedStore|null}
 */
export const getClusterSharedStore = (): SharedStore | null => {
    if (!ClusterRegistry.hasInstance()) {
        return null;
    }

    return ClusterRegistry.getInstance().getStore();
};