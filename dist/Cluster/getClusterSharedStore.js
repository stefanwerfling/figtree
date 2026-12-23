import { ClusterRegistry } from './ClusterRegistry.js';
export const getClusterSharedStore = () => {
    if (!ClusterRegistry.hasInstance()) {
        return null;
    }
    return ClusterRegistry.getInstance().getStore();
};
//# sourceMappingURL=getClusterSharedStore.js.map