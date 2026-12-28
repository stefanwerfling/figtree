import { ProviderEntry } from 'figtree-schemas';
import { BaseProviders } from '../Provider/BaseProviders.js';
import { ClusterPublishable } from './ClusterPublishable.js';
import { IClusterPublishableProvider } from './IClusterPublishableProvider.js';
export declare class ClusterPublishableProviders extends BaseProviders<ProviderEntry, IClusterPublishableProvider> {
    constructor();
    getProvidersPublishables(): Promise<ClusterPublishable[]>;
}
