import { Router } from 'express';
import { ExtractSchemaResultType, Schema } from 'vts';
import { ACLRight } from '../../../ACL/ACLRight.js';
import { DefaultRoute } from './DefaultRoute.js';
import { DefaultRouteCheckUserLogin } from './DefaultRouteCheckUser.js';
export declare const SchemaServiceClusterStatusResponse: import("vts").ObjectSchema<{
    statusCode: import("vts").OrSchema<Schema<unknown, import("vts").SchemaOptions>>;
    msg: import("vts").OptionalSchema<import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    workers: import("vts").Object2Schema<import("vts").StringSchema<import("vts").StringSchemaOptions>, import("vts").ArraySchema<import("vts").ObjectSchema<{
        type: import("vts").EnumSchema<import("figtree-schemas").ServiceType>;
        name: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        status: import("vts").EnumSchema<import("figtree-schemas").ServiceStatus>;
        statusMsg: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        importance: import("vts").EnumSchema<import("figtree-schemas").ServiceImportance>;
        inProcess: import("vts").BooleanSchema;
        dependencies: import("vts").ArraySchema<import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        startedAt: import("vts").OrSchema<import("vts").StringSchema<import("vts").StringSchemaOptions> | import("vts").NullSchema>;
        restartCount: import("vts").NumberSchema;
        logBufferActive: import("vts").BooleanSchema;
        scheduler: import("vts").OptionalSchema<import("vts").ObjectSchema<{
            status: import("vts").EnumSchema<import("figtree-schemas").ServiceStatus>;
            inProcess: import("vts").BooleanSchema;
            lastRun: import("vts").OrSchema<import("vts").StringSchema<import("vts").StringSchemaOptions> | import("vts").NullSchema>;
            lastSuccessAt: import("vts").OrSchema<import("vts").StringSchema<import("vts").StringSchemaOptions> | import("vts").NullSchema>;
            nextRun: import("vts").OrSchema<import("vts").StringSchema<import("vts").StringSchemaOptions> | import("vts").NullSchema>;
            lastDurationMs: import("vts").OrSchema<import("vts").NumberSchema | import("vts").NullSchema>;
            runCount: import("vts").NumberSchema;
            failCount: import("vts").NumberSchema;
            cron: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        }>>;
    }>>>;
}>;
export type ServiceClusterStatusResponse = ExtractSchemaResultType<typeof SchemaServiceClusterStatusResponse>;
export declare const SchemaClusterJobWorkerInfo: import("vts").ObjectSchema<{
    cron: import("vts").StringSchema<import("vts").StringSchemaOptions>;
    exclusive: import("vts").BooleanSchema;
    nextRun: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    runCount: import("vts").NumberSchema;
    skipCount: import("vts").NumberSchema;
    failCount: import("vts").NumberSchema;
    running: import("vts").BooleanSchema;
}>;
export declare const SchemaClusterJobState: import("vts").ObjectSchema<{
    runningOn: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    runningSince: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    lastRunBy: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    lastRunAt: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    lastResult: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    lastError: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    lastDurationMs: import("vts").OrSchema<import("vts").NullSchema | import("vts").NumberSchema>;
}>;
export declare const SchemaClusterJobInfo: import("vts").ObjectSchema<{
    name: import("vts").StringSchema<import("vts").StringSchemaOptions>;
    workers: import("vts").Object2Schema<import("vts").StringSchema<import("vts").StringSchemaOptions>, import("vts").ObjectSchema<{
        cron: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        exclusive: import("vts").BooleanSchema;
        nextRun: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        runCount: import("vts").NumberSchema;
        skipCount: import("vts").NumberSchema;
        failCount: import("vts").NumberSchema;
        running: import("vts").BooleanSchema;
    }>>;
    state: import("vts").OrSchema<import("vts").NullSchema | import("vts").ObjectSchema<{
        runningOn: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        runningSince: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        lastRunBy: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        lastRunAt: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        lastResult: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        lastError: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
        lastDurationMs: import("vts").OrSchema<import("vts").NullSchema | import("vts").NumberSchema>;
    }>>;
    locked: import("vts").BooleanSchema;
    stale: import("vts").BooleanSchema;
}>;
export declare const SchemaServiceClusterJobsResponse: import("vts").ObjectSchema<{
    statusCode: import("vts").OrSchema<Schema<unknown, import("vts").SchemaOptions>>;
    msg: import("vts").OptionalSchema<import("vts").StringSchema<import("vts").StringSchemaOptions>>;
    scope: import("vts").StringSchema<import("vts").StringSchemaOptions>;
    jobs: import("vts").ArraySchema<import("vts").ObjectSchema<{
        name: import("vts").StringSchema<import("vts").StringSchemaOptions>;
        workers: import("vts").Object2Schema<import("vts").StringSchema<import("vts").StringSchemaOptions>, import("vts").ObjectSchema<{
            cron: import("vts").StringSchema<import("vts").StringSchemaOptions>;
            exclusive: import("vts").BooleanSchema;
            nextRun: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            runCount: import("vts").NumberSchema;
            skipCount: import("vts").NumberSchema;
            failCount: import("vts").NumberSchema;
            running: import("vts").BooleanSchema;
        }>>;
        state: import("vts").OrSchema<import("vts").NullSchema | import("vts").ObjectSchema<{
            runningOn: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            runningSince: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            lastRunBy: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            lastRunAt: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            lastResult: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            lastError: import("vts").OrSchema<import("vts").NullSchema | import("vts").StringSchema<import("vts").StringSchemaOptions>>;
            lastDurationMs: import("vts").OrSchema<import("vts").NullSchema | import("vts").NumberSchema>;
        }>>;
        locked: import("vts").BooleanSchema;
        stale: import("vts").BooleanSchema;
    }>>;
}>;
export type ServiceClusterJobsResponse = ExtractSchemaResultType<typeof SchemaServiceClusterJobsResponse>;
export type ServiceRouteACLRights = {
    status: ACLRight;
    start: ACLRight;
    stop: ACLRight;
    invoke: ACLRight;
    clusterStatus?: ACLRight;
    logStart?: ACLRight;
    logStop?: ACLRight;
    logFetch?: ACLRight;
};
export declare class ServiceRoute extends DefaultRoute {
    protected _backendInstanceName: string;
    protected _onlyUserAccess: boolean | DefaultRouteCheckUserLogin;
    protected _accessRights?: ServiceRouteACLRights;
    constructor(backendInstanceName: string, onlyUserAccess?: boolean | DefaultRouteCheckUserLogin, accessRights?: ServiceRouteACLRights);
    getExpressRouter(): Router;
    private static _localJobs;
}
