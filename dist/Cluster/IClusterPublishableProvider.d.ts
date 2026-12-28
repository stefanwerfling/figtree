import { ProviderEntry } from 'figtree-schemas';
import { IProvider } from '../Provider/IProvider.js';
import { ClusterPublishable } from './ClusterPublishable.js';
export interface IClusterPublishableProvider extends IProvider<ProviderEntry> {
    getPublishables(): ClusterPublishable[] | Promise<ClusterPublishable[]>;
}
