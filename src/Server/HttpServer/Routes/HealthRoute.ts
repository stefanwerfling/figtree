import {Router} from 'express';
import {HandlerResultType} from 'figtree-schemas';
import {ACLRight} from '../../../ACL/ACLRight.js';
import {BackendApp} from '../../../Application/BackendApp.js';
import {HealthReporter, HealthReporterOptions, HealthStatus, SchemaHealthReport} from '../../../Health/HealthReporter.js';
import {DefaultRoute} from './DefaultRoute.js';
import {DefaultRouteCheckUserLogin} from './DefaultRouteCheckUser.js';

/**
 * Options of the {@link HealthRoute}
 */
export type HealthRouteOptions = HealthReporterOptions & {

    /**
     * Require a logged-in user. Default false, so load balancers and container
     * orchestrators can probe the route.
     */
    onlyUserAccess?: boolean | DefaultRouteCheckUserLogin;

    /**
     * ACL right for the route (only with `onlyUserAccess`).
     */
    aclRight?: ACLRight;

    /**
     * Include the list of checks (service and check names, details) in the
     * response. Default false: an unauthenticated route should not reveal the
     * internal structure of the backend.
     */
    details?: boolean;
};

/**
 * Health route: `GET /json/v1/health`.
 *
 * Answers HTTP 200 while the backend is `ok` or `degraded` and HTTP 503 when
 * it is in `error`, so it can be used directly as a load balancer or
 * orchestrator probe. The body always carries `status`; `checks` only with
 * `details: true`. See {@link HealthReporter} for how the status is derived.
 *
 * Not registered automatically — add it to the route loader of the host.
 */
export class HealthRoute extends DefaultRoute {

    protected readonly _backendInstanceName: string;

    protected readonly _options: HealthRouteOptions;

    protected readonly _reporter: HealthReporter;

    /**
     * Constructor
     * @param {string} backendInstanceName
     * @param {HealthRouteOptions} options
     */
    public constructor(backendInstanceName: string, options: HealthRouteOptions = {}) {
        super();
        this._backendInstanceName = backendInstanceName;
        this._options = options;
        this._reporter = new HealthReporter(options);
    }

    /**
     * Get Express Router
     * @return {Router}
     */
    public override getExpressRouter(): Router {
        this._get(
            this._getUrl('v1', 'health', ''),
            this._options.onlyUserAccess ?? false,
            async(_request, response) => {
                const backend = BackendApp.getInstance(this._backendInstanceName);
                const report = await this._reporter.report(backend ? backend.getServiceManager() : null);
                const body = this._options.details ? report : {statusCode: report.statusCode, status: report.status};

                response.set('Cache-Control', 'no-store');
                response.status(report.status === HealthStatus.error ? 503 : 200).json(body);

                return {type: HandlerResultType.handled};
            },
            {
                description: 'Health of the backend (HTTP 503 when unhealthy)',
                tags: ['health'],
                responseBodySchema: SchemaHealthReport,
                aclRight: this._options.aclRight
            }
        );

        return super.getExpressRouter();
    }

}