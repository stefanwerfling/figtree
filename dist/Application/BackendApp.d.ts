import { ConfigOptions, DefaultArgs } from 'figtree-schemas';
import { Schema } from 'vts';
import { ClusterRegistry } from '../Cluster/ClusterRegistry.js';
import { ConfigBackend } from '../Config/ConfigBackend.js';
import { ServiceManager } from '../Service/ServiceManager.js';
import TransportStream from 'winston-transport';
export declare abstract class BackendApp<A extends DefaultArgs, _C extends ConfigOptions> {
    private static _instances;
    static getInstance(name: string): BackendApp<any, any> | null;
    protected _appName: string;
    protected _args: A | null;
    protected _serviceManager: ServiceManager;
    protected _pluginLoggerTransports: TransportStream[];
    protected constructor(name?: string);
    protected _getArgSchema(): Schema<A> | null;
    protected _getConfigInstance(): ConfigBackend;
    protected _loadConfig(): Promise<boolean>;
    protected _initLogger(): void;
    protected _initServices(): Promise<void>;
    protected _startPluginServices(): Promise<void>;
    protected _initLoggerFromPlugins(): Promise<void>;
    protected _registerClusterPublishablesFromPlugins(registry: ClusterRegistry): Promise<void>;
    protected _closePluginLoggerTransports(): void;
    protected _initServicesFromPlugins(): Promise<void>;
    protected _initACLFromPlugins(): Promise<void>;
    start(): Promise<void>;
    private _fireLifecycleEvents;
    getServiceManager(): ServiceManager;
}
