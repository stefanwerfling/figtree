import { ServiceStatus } from 'figtree-schemas';
import path from 'path';
import { ACL } from '../ACL/ACL.js';
import { ACLContributionProviders } from '../ACL/ACLContributionProviders.js';
import { ClusterEvents } from '../Cluster/ClusterEvents.js';
import { ClusterPublishableProviders } from '../Cluster/ClusterPublishableProviders.js';
import { ClusterJobCoordinator } from '../Cluster/ClusterJobCoordinator.js';
import { ClusterRegistry } from '../Cluster/ClusterRegistry.js';
import { Config } from '../Config/Config.js';
import { ConfigBackend } from '../Config/ConfigBackend.js';
import { ConfigSchemaProviders } from '../Config/ConfigSchemaProviders.js';
import { Args } from '../Env/Args.js';
import { CliCommandProviders } from './Cli/CliCommandProviders.js';
import { CliCommandRunner } from './Cli/CliCommandRunner.js';
import { Logger } from '../Logger/Logger.js';
import { LoggerTransportProviders } from '../Logger/LoggerTransportProviders.js';
import { OnBackendLifecycleEvent } from '../Plugins/OnBackendLifecycleEvent.js';
import { PluginManager } from '../Plugins/PluginManager.js';
import { PluginService } from './Services/PluginService.js';
import { CronJobProviders } from '../Service/CronJobProviders.js';
import { ServiceAbstract } from '../Service/ServiceAbstract.js';
import { ServiceManager } from '../Service/ServiceManager.js';
import { ServiceProviders } from '../Service/ServiceProviders.js';
import { FileHelper } from '../Utils/FileHelper.js';
import exitHook from 'async-exit-hook';
export class BackendApp {
    static _instances = new Map();
    static getInstance(name) {
        if (BackendApp._instances.has(name)) {
            return BackendApp._instances.get(name) ?? null;
        }
        return null;
    }
    _appName = 'figtree';
    _args = null;
    _serviceManager = new ServiceManager();
    _pluginLoggerTransports = [];
    constructor(name = 'figtree') {
        this._appName = name;
        BackendApp._instances.set(name, this);
    }
    _getArgSchema() {
        return null;
    }
    _getConfigInstance() {
        return ConfigBackend.getInstance();
    }
    async _loadConfig() {
        const argSchema = this._getArgSchema();
        let configfile = null;
        if (argSchema !== null) {
            this._args = Args.get(argSchema);
            if (this._args.config) {
                configfile = this._args.config;
                try {
                    if (!await FileHelper.fileExist(configfile)) {
                        console.log(`BackendApp::_loadCofig: Config not found: ${configfile}, exit.`);
                        return false;
                    }
                }
                catch (err) {
                    console.log(`BackendApp::_loadCofig: Config is not load: ${configfile}, exit.`);
                    console.error(err);
                    return false;
                }
            }
        }
        if (configfile === null) {
            const defaultConfig = path.join(path.resolve(), `/${Config.DEFAULT_CONFIG_FILE}`);
            if (await FileHelper.fileExist(defaultConfig)) {
                console.log(`BackendApp::_loadCofig: Found and use setup config: ${defaultConfig} ....`);
                configfile = defaultConfig;
            }
        }
        let useEnv = false;
        if (this._args) {
            if (this._args.envargs && this._args.envargs === '1') {
                useEnv = true;
            }
        }
        const tConfig = await this._getConfigInstance().load(configfile, useEnv);
        if (tConfig === null) {
            console.log(`BackendApp::_loadCofig: Configloader is return empty config, please check your configfile: ${configfile}`);
            return false;
        }
        return true;
    }
    _initLogger() {
        Logger.getLogger();
    }
    async _initServices() {
    }
    async _startPluginServices() {
        for (const service of this._serviceManager.getServicesOf(PluginService)) {
            const depsReady = service.getServiceDependencies().every((dep) => this._serviceManager.getByName(dep)?.getStatus() === ServiceStatus.Success);
            if (depsReady) {
                await this._serviceManager.start(service.getServiceName());
            }
        }
    }
    _getCliCommands() {
        return [];
    }
    async _runCliCommand(argv) {
        const commands = [...this._getCliCommands()];
        if (PluginManager.hasInstance()) {
            try {
                commands.push(...await new CliCommandProviders().getProvidersCommands());
            }
            catch (err) {
                Logger.getLogger().warn('BackendApp::_runCliCommand: failed to load plugin commands', err);
            }
        }
        try {
            return await new CliCommandRunner(commands).run(argv, this._serviceManager);
        }
        finally {
            await this._stopRunningServices();
            this._closePluginLoggerTransports();
        }
    }
    async _stopRunningServices() {
        for (const service of [...this._serviceManager.getServicesOf(ServiceAbstract)].reverse()) {
            if (service.getStatus() !== ServiceStatus.Success) {
                continue;
            }
            try {
                await this._serviceManager.stop(service.getServiceName());
            }
            catch (err) {
                Logger.getLogger().warn('BackendApp::_stopRunningServices: stopping "%s" failed', service.getServiceName(), err);
            }
        }
    }
    async _validatePluginConfigs() {
        if (!PluginManager.hasInstance()) {
            return;
        }
        const config = this._getConfigInstance();
        const providers = await new ConfigSchemaProviders().getProviders();
        const failures = [];
        const claimed = new Set();
        for (const provider of providers) {
            const key = provider.getConfigKey();
            claimed.add(key);
            if (config.getPluginConfig(key) === undefined) {
                if (provider.isConfigRequired?.() ?? false) {
                    failures.push(`plugin_config.${key}: missing (required by plugin "${provider.getName()}")`);
                }
                continue;
            }
            const errors = [];
            if (!config.validatePluginConfig(key, provider.getConfigSchema(), errors)) {
                failures.push(`plugin_config.${key} (plugin "${provider.getName()}"): ${JSON.stringify(errors)}`);
            }
        }
        for (const key of config.getPluginConfigKeys()) {
            if (!claimed.has(key)) {
                Logger.getLogger().warn('BackendApp::_validatePluginConfigs: plugin_config.%s is not used by any loaded plugin', key);
            }
        }
        if (failures.length > 0) {
            for (const failure of failures) {
                Logger.getLogger().error('BackendApp::_validatePluginConfigs: invalid plugin config: %s', failure);
            }
            throw new Error(`Invalid plugin config: ${failures.join('; ')}`);
        }
    }
    async _initLoggerFromPlugins() {
        if (!PluginManager.hasInstance()) {
            return;
        }
        let transports;
        try {
            transports = await new LoggerTransportProviders().getProvidersTransports();
        }
        catch (err) {
            Logger.getLogger().warn('BackendApp::_initLoggerFromPlugins: failed to load plugin logger transports', err);
            return;
        }
        const logger = Logger.getLogger();
        for (const transport of transports) {
            if (logger.transports.includes(transport) || this._pluginLoggerTransports.includes(transport)) {
                continue;
            }
            logger.add(transport);
            this._pluginLoggerTransports.push(transport);
        }
        if (this._pluginLoggerTransports.length > 0) {
            logger.info('BackendApp::_initLoggerFromPlugins: added %d plugin logger transport(s)', this._pluginLoggerTransports.length);
        }
    }
    async _registerClusterPublishablesFromPlugins(registry) {
        if (!PluginManager.hasInstance()) {
            return;
        }
        let publishables;
        try {
            publishables = await new ClusterPublishableProviders().getProvidersPublishables();
        }
        catch (err) {
            Logger.getLogger().warn('BackendApp::_registerClusterPublishablesFromPlugins: failed to load plugin publishables', err);
            return;
        }
        for (const item of publishables) {
            const namespace = item.getNamespace();
            if (registry.getNamespaces().includes(namespace)) {
                Logger.getLogger().warn('BackendApp::_registerClusterPublishablesFromPlugins: skipping plugin publishable "%s" — the namespace is already registered', namespace);
                continue;
            }
            registry.register(item);
        }
    }
    _closePluginLoggerTransports() {
        const logger = Logger.getLogger();
        for (const transport of this._pluginLoggerTransports) {
            try {
                logger.remove(transport);
                transport.close?.();
            }
            catch (err) {
                console.error('BackendApp::_closePluginLoggerTransports: closing a transport failed', err);
            }
        }
        this._pluginLoggerTransports = [];
    }
    async _initServicesFromPlugins() {
        if (!PluginManager.hasInstance()) {
            return;
        }
        let services;
        try {
            const [plainServices, cronJobs] = await Promise.all([
                new ServiceProviders().getProvidersServices(),
                new CronJobProviders().getProvidersJobs()
            ]);
            services = [...plainServices, ...cronJobs];
        }
        catch (err) {
            Logger.getLogger().warn('BackendApp::_initServicesFromPlugins: failed to load plugin services', err);
            return;
        }
        for (const { service, roles } of services) {
            const name = service.getServiceName();
            if (this._serviceManager.getByName(name) !== null) {
                Logger.getLogger().warn('BackendApp::_initServicesFromPlugins: skipping plugin service "%s" — a service with that name is already registered', name);
                continue;
            }
            this._serviceManager.add(service, roles);
            Logger.getLogger().info('BackendApp::_initServicesFromPlugins: registered plugin service "%s"', name);
        }
    }
    async _initACLFromPlugins() {
        if (!PluginManager.hasInstance()) {
            return;
        }
        let controllers;
        try {
            controllers = await new ACLContributionProviders().getProvidersControllers();
        }
        catch (err) {
            Logger.getLogger().warn('BackendApp::_initACLFromPlugins: failed to load plugin ACL controllers', err);
            return;
        }
        const acl = ACL.getInstance();
        for (const controller of controllers) {
            acl.addController(controller);
        }
        if (controllers.length > 0) {
            Logger.getLogger().info('BackendApp::_initACLFromPlugins: registered %d plugin ACL controller(s)', controllers.length);
        }
    }
    async start() {
        if (!await this._loadConfig()) {
            return;
        }
        this._initLogger();
        Logger.getLogger().info('Start %s Service ...', Config.getInstance().getAppName());
        process.on('uncaughtException', (err) => {
            Logger.getLogger().error(err);
        });
        process.on('unhandledRejection', (reason, promise) => {
            Logger.getLogger().error(reason);
            Logger.getLogger().error(promise);
        });
        const commandArgv = Args.getCommandArgv();
        if (commandArgv === null) {
            this._registerExitHook();
        }
        Logger.getLogger().info('Start %s Service ...', Config.getInstance().getAppName());
        await this._initServices();
        await this._startPluginServices();
        await this._validatePluginConfigs();
        await this._initLoggerFromPlugins();
        await this._initServicesFromPlugins();
        await this._initACLFromPlugins();
        if (commandArgv !== null) {
            const exitCode = await this._runCliCommand(commandArgv);
            process.exitCode = exitCode;
            return;
        }
        await ClusterEvents.start();
        if (ClusterRegistry.hasInstance()) {
            if (!ClusterJobCoordinator.hasInstance()) {
                ClusterJobCoordinator.initialize(ClusterRegistry.getInstance().getStore());
            }
            const coordinator = ClusterJobCoordinator.getInstance();
            coordinator.setJobsProvider(() => this._serviceManager.getJobs());
            await coordinator.start();
        }
        await this._serviceManager.startAll();
        if (ClusterRegistry.hasInstance()) {
            const registry = ClusterRegistry.getInstance();
            registry.register(this._serviceManager);
            if (ClusterJobCoordinator.hasInstance()) {
                registry.register(ClusterJobCoordinator.getInstance());
            }
            await this._registerClusterPublishablesFromPlugins(registry);
            await registry.start();
        }
        await this._fireLifecycleEvents('start');
    }
    _registerExitHook() {
        exitHook(async (callback) => {
            const timeout = new Promise((resolve) => {
                setTimeout(() => {
                    Logger.getLogger().warn('BackendApp::start::exitHook: Shutdown timeout reached, forcing exit.');
                    resolve();
                }, 10_000);
            });
            try {
                Logger.getLogger().info('Stop %s Service ...', Config.getInstance().getAppName());
                await this._fireLifecycleEvents('stop');
                if (ClusterRegistry.hasInstance()) {
                    await ClusterRegistry.getInstance().stop();
                }
                if (ClusterJobCoordinator.hasInstance()) {
                    await ClusterJobCoordinator.getInstance().stop();
                }
                await Promise.race([this._serviceManager.stopAll(), timeout]);
                this._closePluginLoggerTransports();
                Logger.getLogger().info('... End.');
            }
            catch (e) {
                Logger.getLogger().error('BackendApp::start::exitHook: Error during shutdown:', e);
                console.trace();
            }
            finally {
                callback();
            }
        });
    }
    async _fireLifecycleEvents(phase) {
        if (!PluginManager.hasInstance()) {
            return;
        }
        const events = PluginManager.getInstance().getAllEvents(OnBackendLifecycleEvent);
        for (const event of events) {
            try {
                if (phase === 'start') {
                    await event.onStart();
                }
                else {
                    await event.onStop();
                }
            }
            catch (err) {
                Logger.getLogger().error(`BackendApp::lifecycle::${phase}: plugin event ${event.getName()} failed`, err);
            }
        }
    }
    getServiceManager() {
        return this._serviceManager;
    }
}
//# sourceMappingURL=BackendApp.js.map