import { ServiceImportance, ServiceStatus } from 'figtree-schemas';
import { Vts } from 'vts';
import { PluginManager } from '../Plugins/PluginManager.js';
import { HealthCheckProviders } from './HealthCheckProviders.js';
export var HealthStatus;
(function (HealthStatus) {
    HealthStatus["ok"] = "ok";
    HealthStatus["degraded"] = "degraded";
    HealthStatus["error"] = "error";
})(HealthStatus || (HealthStatus = {}));
export const SchemaHealthReportCheck = Vts.object({
    name: Vts.string(),
    source: Vts.enum({ service: 'service', plugin: 'plugin' }),
    ok: Vts.boolean(),
    critical: Vts.boolean(),
    detail: Vts.optional(Vts.string()),
    durationMs: Vts.number()
});
export const SchemaHealthReport = Vts.object({
    statusCode: Vts.string(),
    status: Vts.enum(HealthStatus),
    checks: Vts.optional(Vts.array(SchemaHealthReportCheck))
});
export class HealthReporter {
    static DEFAULT_TIMEOUT_MS = 2000;
    static DEFAULT_CACHE_MS = 1000;
    _timeoutMs;
    _cacheMs;
    _cached = null;
    constructor(options = {}) {
        this._timeoutMs = options.timeoutMs ?? HealthReporter.DEFAULT_TIMEOUT_MS;
        this._cacheMs = options.cacheMs ?? HealthReporter.DEFAULT_CACHE_MS;
    }
    async report(serviceManager) {
        const now = Date.now();
        if (this._cached !== null && now - this._cached.at < this._cacheMs) {
            return this._cached.report;
        }
        const report = this._evaluate(serviceManager);
        this._cached = { at: now, report: report };
        try {
            return await report;
        }
        catch (err) {
            this._cached = null;
            throw err;
        }
    }
    async _evaluate(serviceManager) {
        const checks = [];
        if (serviceManager === null) {
            checks.push({ name: 'backend', source: 'service', ok: false, critical: true, detail: 'backend not found', durationMs: 0 });
        }
        else {
            for (const info of serviceManager.getInfoList()) {
                const ok = info.status === ServiceStatus.Success;
                checks.push({
                    name: info.name,
                    source: 'service',
                    ok: ok,
                    critical: info.importance !== ServiceImportance.Optional,
                    ...ok ? {} : { detail: `status ${info.status}` },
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
        return { statusCode: status === HealthStatus.error ? 'error' : 'ok', status: status, checks: checks };
    }
    async _runPluginChecks() {
        if (!PluginManager.hasInstance()) {
            return [];
        }
        const pluginChecks = await new HealthCheckProviders().getProvidersChecks();
        return Promise.all(pluginChecks.map(async (check) => this._runCheck(check)));
    }
    async _runCheck(check) {
        const start = Date.now();
        let timer;
        let result;
        try {
            const timeout = new Promise((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(new Error(`timeout after ${this._timeoutMs} ms`));
                }, this._timeoutMs);
            });
            const value = await Promise.race([check.check(), timeout]);
            result = typeof value === 'boolean' ? { ok: value } : value;
        }
        catch (err) {
            result = { ok: false, detail: err instanceof Error ? err.message : String(err) };
        }
        finally {
            clearTimeout(timer);
        }
        return {
            name: check.name,
            source: 'plugin',
            ok: result.ok,
            critical: check.critical ?? true,
            ...result.detail === undefined ? {} : { detail: result.detail },
            durationMs: Date.now() - start
        };
    }
}
//# sourceMappingURL=HealthReporter.js.map