import { ProviderEntry } from 'figtree-schemas';
import { BaseProviders } from '../Provider/BaseProviders.js';
import { HealthCheck, IHealthCheckProvider } from './IHealthCheckProvider.js';
export declare class HealthCheckProviders extends BaseProviders<ProviderEntry, IHealthCheckProvider> {
    constructor();
    getProvidersChecks(): Promise<HealthCheck[]>;
}
