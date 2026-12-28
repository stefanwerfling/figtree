import {ProviderEntry} from 'figtree-schemas';
import {IProvider} from '../Provider/IProvider.js';

/**
 * Result of a single health check. A plain boolean is accepted as a shorthand
 * for `{ok}`.
 */
export type HealthCheckResult = {
    ok: boolean;
    detail?: string;
};

/**
 * A named health probe contributed by a plugin, e.g. reachability of an
 * external API or a queue.
 */
export interface HealthCheck {

    /**
     * Name shown in the health report (only with `details` enabled).
     */
    readonly name: string;

    /**
     * A failing critical check makes the backend unhealthy (HTTP 503); a
     * failing non-critical check only marks it as degraded. Default: true.
     */
    readonly critical?: boolean;

    /**
     * Run the probe. Should be cheap: it runs when the health route is called
     * (results are cached for a short time) and is aborted after the route's
     * timeout. A thrown error counts as failed.
     * @return {Promise<boolean|HealthCheckResult>}
     */
    check(): Promise<boolean | HealthCheckResult>;

}

/**
 * Interface for a health check provider — a plugin contributing health probes
 * to the host's `HealthRoute`.
 */
export interface IHealthCheckProvider extends IProvider<ProviderEntry> {

    /**
     * Return the health checks of this plugin. May be sync or async.
     * @return {HealthCheck[]}
     */
    getHealthChecks(): HealthCheck[] | Promise<HealthCheck[]>;

}