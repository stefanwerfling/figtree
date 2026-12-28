import {ServiceImportance, ServiceStatus} from 'figtree-schemas';
import {ExtractSchemaResultType, Vts} from 'vts';
import {PluginManager} from '../Plugins/PluginManager.js';
import {ServiceManager} from '../Service/ServiceManager.js';
import {HealthCheckProviders} from './HealthCheckProviders.js';
import {HealthCheck, HealthCheckResult} from './IHealthCheckProvider.js';

/**
 * Overall health state
 */
export enum HealthStatus {
    ok = 'ok',
    degraded = 'degraded',
    error = 'error'
}

/**
 * One entry of the health report
 */
export const SchemaHealthReportCheck = Vts.object({
    name: Vts.string(),
    source: Vts.enum({service: 'service', plugin: 'plugin'} as const),
    ok: Vts.boolean(),
    critical: Vts.boolean(),
    detail: Vts.optional(Vts.string()),
    durationMs: Vts.number()
});

export type HealthReportCheck = ExtractSchemaResultType<typeof SchemaHealthReportCheck>;

/**
 * Health report; `checks` is only included with details enabled
 */
export const SchemaHealthReport = Vts.object({
    statusCode: Vts.string(),
    status: Vts.enum(HealthStatus),
    checks: Vts.optional(Vts.array(SchemaHealthReportCheck))
});

export type HealthReport = ExtractSchemaResultType<typeof SchemaHealthReport>;

/**
 * Options of the {@link HealthReporter}
 */
export type HealthReporterOptions = {

    /**
     * Abort a plugin health check after this time (counts as failed). Default 2000 ms.
     */
    timeoutMs?: number;

    /**
     * Reuse a report for this long, so frequent probes (load balancer, many
     * workers) do not run the plugin checks every time. 0 disables the cache.
     * Default 1000 ms.
     */
    cacheMs?: number;
};

/**
 * Builds the health report from the service states and the plugin health checks.
 *
 * Services are judged by their status, which the `ServiceManager` health
 * monitor keeps up to date through `healthCheck()`; the reporter does not
 * probe them again. A Critical or Important service that is not running makes
 * the report `error`, an Optional one `degraded`.
 */
export class HealthReporter {

    public static readonly DEFAULT_TIMEOUT_MS = 2000;

    public static readonly DEFAULT_CACHE_MS = 1000;

    protected readonly _timeoutMs: number;

    protected readonly _cacheMs: number;

    protected _cached: {at: number; report: Promise<HealthReport>;} | null = null;

    public constructor(options: HealthReporterOptions = {}) {
        this._timeoutMs = options.timeoutMs ?? HealthReporter.DEFAULT_TIMEOUT_MS;
        this._cacheMs = options.cacheMs ?? HealthReporter.DEFAULT_CACHE_MS;
    }

    /**
     * Return the current report (cached for `cacheMs`; concurrent callers share
     * one evaluation).
     * @param {ServiceManager|null} serviceManager
     * @return {HealthReport}
     */
    public async report(serviceManager: ServiceManager | null): Promise<HealthReport> {
        const now = Date.now();

        if (this._cached !== null && now - this._cached.at < this._cacheMs) {
            return this._cached.report;
        }

        const report = this._evaluate(serviceManager);
        this._cached = {at: now, report: report};

        try {
            return await report;
        } catch (err) {
            this._cached = null;
            throw err;
        }
    }

    /**
     * Evaluate services and plugin checks
     * @param {ServiceManager|null} serviceManager
     * @return {HealthReport}
     * @protected
     */
    protected async _evaluate(serviceManager: ServiceManager | null): Promise<HealthReport> {
        const checks: HealthReportCheck[] = [];

        if (serviceManager === null) {
            checks.push({name: 'backend', source: 'service', ok: false, critical: true, detail: 'backend not found', durationMs: 0});
        } else {
            for (const info of serviceManager.getInfoList()) {
                const ok = info.status === ServiceStatus.Success;

                checks.push({
                    name: info.name,
                    source: 'service',
                    ok: ok,
                    critical: info.importance !== ServiceImportance.Optional,
                    ...ok ? {} : {detail: `status ${info.status}`},
                    durationMs: 0
                });
            }
        }

        checks.push(...await this._runPluginChecks());

        let status = HealthStatus.ok;

        for (const check of checks) {
            if (!check.ok) {
                if (check.critical) {
                    status = HealthStatus.error;
                    break;
                }

                status = HealthStatus.degraded;
            }
        }

        return {statusCode: status === HealthStatus.error ? 'error' : 'ok', status: status, checks: checks};
    }

    /**
     * Run all plugin health checks in parallel, each with a timeout
     * @return {HealthReportCheck[]}
     * @protected
     */
    protected async _runPluginChecks(): Promise<HealthReportCheck[]> {
        if (!PluginManager.hasInstance()) {
            return [];
        }

        const pluginChecks = await new HealthCheckProviders().getProvidersChecks();

        return Promise.all(pluginChecks.map(async(check) => this._runCheck(check)));
    }

    /**
     * Run one check with timeout; a throw or timeout counts as failed
     * @param {HealthCheck} check
     * @return {HealthReportCheck}
     * @protected
     */
    protected async _runCheck(check: HealthCheck): Promise<HealthReportCheck> {
        const start = Date.now();
        let timer: NodeJS.Timeout | undefined;
        let result: HealthCheckResult;

        try {
            const timeout = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(new Error(`timeout after ${this._timeoutMs} ms`));
                }, this._timeoutMs);
            });

            const value = await Promise.race([check.check(), timeout]);
            result = typeof value === 'boolean' ? {ok: value} : value;
        } catch (err) {
            result = {ok: false, detail: err instanceof Error ? err.message : String(err)};
        } finally {
            clearTimeout(timer);
        }

        return {
            name: check.name,
            source: 'plugin',
            ok: result.ok,
            critical: check.critical ?? true,
            ...result.detail === undefined ? {} : {detail: result.detail},
            durationMs: Date.now() - start
        };
    }

}