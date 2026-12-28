import { ProviderEntry } from 'figtree-schemas';
import { IProvider } from '../Provider/IProvider.js';
export type HealthCheckResult = {
    ok: boolean;
    detail?: string;
};
export interface HealthCheck {
    readonly name: string;
    readonly critical?: boolean;
    check(): Promise<boolean | HealthCheckResult>;
}
export interface IHealthCheckProvider extends IProvider<ProviderEntry> {
    getHealthChecks(): HealthCheck[] | Promise<HealthCheck[]>;
}
