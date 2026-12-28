import { HandlerResultType } from 'figtree-schemas';
import { BackendApp } from '../../../Application/BackendApp.js';
import { HealthReporter, HealthStatus, SchemaHealthReport } from '../../../Health/HealthReporter.js';
import { DefaultRoute } from './DefaultRoute.js';
export class HealthRoute extends DefaultRoute {
    _backendInstanceName;
    _options;
    _reporter;
    constructor(backendInstanceName, options = {}) {
        super();
        this._backendInstanceName = backendInstanceName;
        this._options = options;
        this._reporter = new HealthReporter(options);
    }
    getExpressRouter() {
        this._get(this._getUrl('v1', 'health', ''), this._options.onlyUserAccess ?? false, async (_request, response) => {
            const backend = BackendApp.getInstance(this._backendInstanceName);
            const report = await this._reporter.report(backend ? backend.getServiceManager() : null);
            const body = this._options.details ? report : { statusCode: report.statusCode, status: report.status };
            response.set('Cache-Control', 'no-store');
            response.status(report.status === HealthStatus.error ? 503 : 200).json(body);
            return { type: HandlerResultType.handled };
        }, {
            description: 'Health of the backend (HTTP 503 when unhealthy)',
            tags: ['health'],
            responseBodySchema: SchemaHealthReport,
            aclRight: this._options.aclRight
        });
        return super.getExpressRouter();
    }
}
//# sourceMappingURL=HealthRoute.js.map