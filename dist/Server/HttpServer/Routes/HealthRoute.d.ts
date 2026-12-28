import { Router } from 'express';
import { ACLRight } from '../../../ACL/ACLRight.js';
import { HealthReporter, HealthReporterOptions } from '../../../Health/HealthReporter.js';
import { DefaultRoute } from './DefaultRoute.js';
import { DefaultRouteCheckUserLogin } from './DefaultRouteCheckUser.js';
export type HealthRouteOptions = HealthReporterOptions & {
    onlyUserAccess?: boolean | DefaultRouteCheckUserLogin;
    aclRight?: ACLRight;
    details?: boolean;
};
export declare class HealthRoute extends DefaultRoute {
    protected readonly _backendInstanceName: string;
    protected readonly _options: HealthRouteOptions;
    protected readonly _reporter: HealthReporter;
    constructor(backendInstanceName: string, options?: HealthRouteOptions);
    getExpressRouter(): Router;
}
