import { ExtractSchemaResultType } from 'vts';
import { ServiceManager } from '../Service/ServiceManager.js';
import { HealthCheck } from './IHealthCheckProvider.js';
export declare enum HealthStatus {
    ok = "ok",
    degraded = "degraded",
    error = "error"
}
export declare const SchemaHealthReportCheck: import("vts").ObjectSchema<{
    name: import("vts").StringSchema<import("vts").StringSchemaOptions>;
    source: import("vts").EnumSchema<"plugin" | "service">;
    ok: import("vts").BooleanSchema;
    critical: import("vts").BooleanSchema;
    detail: import("vts").OptionalSchema<import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    durationMs: import("vts").NumberSchema;
}>;
export type HealthReportCheck = ExtractSchemaResultType<typeof SchemaHealthReportCheck>;
export declare const SchemaHealthReport: import("vts").ObjectSchema<{
    statusCode: import("vts").StringSchema<import("vts").StringSchemaOptions>;
    status: import("vts").EnumSchema<HealthStatus>;
    checks: import("vts").OptionalSchema<import("vts").ArraySchema<import("vts").ObjectSchema<{
        name: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        source: import("vts").EnumSchema<"plugin" | "service">;
        ok: import("vts").BooleanSchema;
        critical: import("vts").BooleanSchema;
        detail: import("vts").OptionalSchema<import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        durationMs: import("vts").NumberSchema;
    }>>>;
}>;
export type HealthReport = ExtractSchemaResultType<typeof SchemaHealthReport>;
export type HealthReporterOptions = {
    timeoutMs?: number;
    cacheMs?: number;
};
export declare class HealthReporter {
    static readonly DEFAULT_TIMEOUT_MS = 2000;
    static readonly DEFAULT_CACHE_MS = 1000;
    protected readonly _timeoutMs: number;
    protected readonly _cacheMs: number;
    protected _cached: {
        at: number;
        report: Promise<HealthReport>;
    } | null;
    constructor(options?: HealthReporterOptions);
    report(serviceManager: ServiceManager | null): Promise<HealthReport>;
    protected _evaluate(serviceManager: ServiceManager | null): Promise<HealthReport>;
    protected _runPluginChecks(): Promise<HealthReportCheck[]>;
    protected _runCheck(check: HealthCheck): Promise<HealthReportCheck>;
}
