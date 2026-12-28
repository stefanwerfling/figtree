import {ConfigOptions, DefaultArgs, ServiceStatus} from 'figtree-schemas';
import path from 'path';
import {Schema, SchemaErrors} from 'vts';
import {ACL} from '../ACL/ACL.js';
import {ACLContributionProviders} from '../ACL/ACLContributionProviders.js';
import {ClusterEvents} from '../Cluster/ClusterEvents.js';
import {ClusterPublishableProviders} from '../Cluster/ClusterPublishableProviders.js';
import {ClusterJobCoordinator} from '../Cluster/ClusterJobCoordinator.js';
import {ClusterRegistry} from '../Cluster/ClusterRegistry.js';
import {Config} from '../Config/Config.js';
import {ConfigBackend} from '../Config/ConfigBackend.js';
import {ConfigSchemaProviders} from '../Config/ConfigSchemaProviders.js';
import {Args} from '../Env/Args.js';
import {CliCommand} from './Cli/CliCommand.js';
import {CliCommandProviders} from './Cli/CliCommandProviders.js';
import {CliCommandRunner} from './Cli/CliCommandRunner.js';
import {Logger} from '../Logger/Logger.js';
import {LoggerTransportProviders} from '../Logger/LoggerTransportProviders.js';
import {OnBackendLifecycleEvent} from '../Plugins/OnBackendLifecycleEvent.js';
import {PluginManager} from '../Plugins/PluginManager.js';
import {PluginService} from './Services/PluginService.js';
import {CronJobProviders} from '../Service/CronJobProviders.js';
import {ServiceAbstract} from '../Service/ServiceAbstract.js';
import {ServiceManager} from '../Service/ServiceManager.js';
import {ServiceProviders} from '../Service/ServiceProviders.js';
import {FileHelper} from '../Utils/FileHelper.js';
import exitHook from 'async-exit-hook';
import TransportStream from 'winston-transport';

/**
 * BackendApp
 * @template A, _C
 */
export abstract class BackendApp<A extends DefaultArgs, _C extends ConfigOptions> {

    /**
     * Hold all instances
     * @private
     */
    private static _instances: Map<string, BackendApp<any, any>> = new Map<string, BackendApp<any, any>>();

    /**
     * Return a global instance from backend by name
     * @param {string} name
     * @return {BackendApp<any, any>|null}
     */
    public static getInstance(name: string): BackendApp<any, any>|null {
        if (BackendApp._instances.has(name)) {
            return BackendApp._instances.get(name) ?? null;
        }

        return null;
    }

    /**
     * Default appname, override this
     * @protected
     */
    protected _appName: string = 'figtree';

    /**
     * Args
     * @protected
     */
    protected _args: A|null = null;

    /**
     * Service Manager
     * @protected
     */
    protected _serviceManager: ServiceManager = new ServiceManager();

    /**
     * Logger transports added from plugins (removed again on shutdown)
     * @protected
     */
    protected _pluginLoggerTransports: TransportStream[] = [];

    /**
     * constructor
     * @param {string} name
     */
    protected constructor(name: string = 'figtree') {
        this._appName = name;
        BackendApp._instances.set(name, this);
    }

    /**
     * Return the Arg Schema
     * @protected
     * @return {Schema<A>|null}
     */
    protected _getArgSchema(): Schema<A>|null {
        return null;
    }

    /**
     * Return the config instance
     * @protected
     */
    protected _getConfigInstance(): ConfigBackend {
        return ConfigBackend.getInstance();
    }

    /**
     * Load Config by env or file
     * @protected
     * @return {boolean}
     */
    protected async _loadConfig(): Promise<boolean> {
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
                } catch (err) {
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

    /**
     * Init Logger
     * @protected
     */
    protected _initLogger(): void {
        Logger.getLogger();
    }

    /**
     * Init the Services
     * @protected
     */
    protected async _initServices(): Promise<void> {
        // override in subclass to register services
    }

    /**
     * Start every registered `PluginService` before the plugin providers are
     * collected. Plugins register their providers in `onEnable()`, which runs
     * inside `PluginService.start()`; without this step
     * `_initServicesFromPlugins()` / `_initACLFromPlugins()` would run before
     * any plugin is loaded and find no providers. `ServiceManager.startAll()`
     * skips services that are already started.
     *
     * A `PluginService` with dependencies that are not started yet is left to
     * `startAll()`. A failing Critical `PluginService` aborts the start, as it
     * would inside `startAll()`.
     * @protected
     */
    protected async _startPluginServices(): Promise<void> {
        // sequential by design — plugin services start in registration order, like in startAll()
        /* eslint-disable no-await-in-loop */
        for (const service of this._serviceManager.getServicesOf(PluginService)) {
            const depsReady = service.getServiceDependencies().every(
                (dep) => this._serviceManager.getByName(dep)?.getStatus() === ServiceStatus.Success
            );

            if (depsReady) {
                await this._serviceManager.start(service.getServiceName());
            }
        }
        /* eslint-enable no-await-in-loop */
    }

    /**
     * CLI commands of the host app. Override to add commands; a host command
     * wins over a plugin command with the same name.
     * @return {CliCommand[]}
     * @protected
     */
    protected _getCliCommands(): CliCommand[] {
        return [];
    }

    /**
     * Run a CLI command (`node app.js -- <command> ...`) instead of the server
     * start. Config, logger and plugins are loaded; only the services the
     * command lists are started. All running services are stopped afterwards.
     * @param {string[]} argv arguments after the command separator
     * @return {number} exit code
     * @protected
     */
    protected async _runCliCommand(argv: string[]): Promise<number> {
        const commands = [...this._getCliCommands()];

        if (PluginManager.hasInstance()) {
            try {
                commands.push(...await new CliCommandProviders().getProvidersCommands());
            } catch (err) {
                Logger.getLogger().warn('BackendApp::_runCliCommand: failed to load plugin commands', err);
            }
        }

        try {
            return await new CliCommandRunner(commands).run(argv, this._serviceManager);
        } finally {
            await this._stopRunningServices();
            this._closePluginLoggerTransports();
        }
    }

    /**
     * Stop the services that are running, in reverse registration order
     * @protected
     */
    protected async _stopRunningServices(): Promise<void> {
        for (const service of [...this._serviceManager.getServicesOf(ServiceAbstract)].reverse()) {
            if (service.getStatus() !== ServiceStatus.Success) {
                continue;
            }

            try {
                // eslint-disable-next-line no-await-in-loop -- reverse dependency order
                await this._serviceManager.stop(service.getServiceName());
            } catch (err) {
                Logger.getLogger().warn('BackendApp::_stopRunningServices: stopping "%s" failed', service.getServiceName(), err);
            }
        }
    }

    /**
     * Validate the `plugin_config` sections against the schemas the plugins
     * provide via `IConfigSchemaProvider`. Runs right after the plugins are
     * loaded, before plugin services, routes and cron jobs start. An invalid or
     * missing required section aborts the start (like an invalid host config);
     * a section no plugin claims is only reported. A no-op without a plugin
     * manager.
     * @throws {Error}
     * @protected
     */
    protected async _validatePluginConfigs(): Promise<void> {
        if (!PluginManager.hasInstance()) {
            return;
        }

        const config = this._getConfigInstance();
        const providers = await new ConfigSchemaProviders().getProviders();
        const failures: string[] = [];
        const claimed = new Set<string>();

        for (const provider of providers) {
            const key = provider.getConfigKey();
            claimed.add(key);

            if (config.getPluginConfig(key) === undefined) {
                if (provider.isConfigRequired?.() ?? false) {
                    failures.push(`plugin_config.${key}: missing (required by plugin "${provider.getName()}")`);
                }

                continue;
            }

            const errors: SchemaErrors = [];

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

    /**
     * Add the winston transports contributed by plugins via
     * `ILoggerTransportProvider` to the logger. Runs right after the plugins
     * are loaded. A no-op without a plugin manager; errors are logged and do
     * not abort startup. A transport instance the logger already has is skipped.
     * @protected
     */
    protected async _initLoggerFromPlugins(): Promise<void> {
        if (!PluginManager.hasInstance()) {
            return;
        }

        let transports: TransportStream[];

        try {
            transports = await new LoggerTransportProviders().getProvidersTransports();
        } catch (err) {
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

    /**
     * Register the cluster publishables contributed by plugins via
     * `IClusterPublishableProvider` with the registry. Runs after all services
     * started, before the first heartbeat. A publishable whose namespace is
     * already registered is skipped with a warning (the namespace is part of
     * the store key). A no-op without a plugin manager; errors are logged.
     * @param {ClusterRegistry} registry
     * @protected
     */
    protected async _registerClusterPublishablesFromPlugins(registry: ClusterRegistry): Promise<void> {
        if (!PluginManager.hasInstance()) {
            return;
        }

        let publishables;

        try {
            publishables = await new ClusterPublishableProviders().getProvidersPublishables();
        } catch (err) {
            Logger.getLogger().warn('BackendApp::_registerClusterPublishablesFromPlugins: failed to load plugin publishables', err);
            return;
        }

        for (const item of publishables) {
            const namespace = item.getNamespace();

            if (registry.getNamespaces().includes(namespace)) {
                Logger.getLogger().warn(
                    'BackendApp::_registerClusterPublishablesFromPlugins: skipping plugin publishable "%s" — the namespace is already registered',
                    namespace
                );

                continue;
            }

            registry.register(item);
        }
    }

    /**
     * Remove and close the plugin logger transports (on shutdown, after all
     * services stopped), so transports that buffer can flush.
     * @protected
     */
    protected _closePluginLoggerTransports(): void {
        const logger = Logger.getLogger();

        for (const transport of this._pluginLoggerTransports) {
            try {
                logger.remove(transport);
                transport.close?.();
            } catch (err) {
                console.error('BackendApp::_closePluginLoggerTransports: closing a transport failed', err);
            }
        }

        this._pluginLoggerTransports = [];
    }

    /**
     * Register services contributed by plugins via `IServiceProvider` and cron
     * jobs contributed via `ICronJobProvider`.
     *
     * Runs after `_initServices()` (so host services are registered first) and
     * before `ServiceManager.startAll()` (so plugin services take part in the
     * normal dependency-ordered startup). A no-op when no plugin manager has
     * been initialized. Errors while collecting providers are logged but do not
     * abort startup; a plugin service whose name collides with an already
     * registered service is skipped with a warning. Cron jobs are normalized to
     * the same shape and default to the `cron` cluster role.
     * @protected
     */
    protected async _initServicesFromPlugins(): Promise<void> {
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
        } catch (err) {
            Logger.getLogger().warn('BackendApp::_initServicesFromPlugins: failed to load plugin services', err);
            return;
        }

        for (const {service, roles} of services) {
            const name = service.getServiceName();

            if (this._serviceManager.getByName(name) !== null) {
                Logger.getLogger().warn(
                    'BackendApp::_initServicesFromPlugins: skipping plugin service "%s" — a service with that name is already registered',
                    name
                );

                continue;
            }

            this._serviceManager.add(service, roles);
            Logger.getLogger().info('BackendApp::_initServicesFromPlugins: registered plugin service "%s"', name);
        }
    }

    /**
     * Register ACL controllers contributed by plugins via
     * `IACLContributionProvider`.
     *
     * Runs before `ServiceManager.startAll()` so the controllers are in place
     * before the HTTP/WebSocket services begin serving traffic. Controllers are
     * appended to the process-wide `ACL` singleton in provider registration
     * order (`ACL.checkAccess` consults them in that order, first match wins). A
     * no-op when no plugin manager has been initialized; errors while collecting
     * providers are logged but do not abort startup.
     * @protected
     */
    protected async _initACLFromPlugins(): Promise<void> {
        if (!PluginManager.hasInstance()) {
            return;
        }

        let controllers;

        try {
            controllers = await new ACLContributionProviders().getProvidersControllers();
        } catch (err) {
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

    /**
     * Start backend app
     */
    public async start(): Promise<void> {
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

        // `node app.js -- <command>`: run a CLI command instead of the server
        const commandArgv = Args.getCommandArgv();

        // Not in command mode: async-exit-hook ends the process with exit code 0
        // on 'beforeExit', which would hide the command's exit code; the command
        // run stops its services itself.
        if (commandArgv === null) {
            this._registerExitHook();
        }

        // -------------------------------------------------------------------------------------------------------------

        Logger.getLogger().info('Start %s Service ...', Config.getInstance().getAppName());
        await this._initServices();
        await this._startPluginServices();
        await this._validatePluginConfigs();
        await this._initLoggerFromPlugins();
        await this._initServicesFromPlugins();
        await this._initACLFromPlugins();

        if (commandArgv !== null) {
            const exitCode = await this._runCliCommand(commandArgv);
            // set once at the end of the command run — nothing else writes the exit code here
            // eslint-disable-next-line require-atomic-updates
            process.exitCode = exitCode;
            return;
        }

        // Cluster set up → attach the ClusterEvents handlers registered so far (no-op without cluster).
        await ClusterEvents.start();

        // Cluster set up → cron jobs coordinate through the same SharedStore.
        // Started BEFORE startAll() so the first tick is already exclusive.
        if (ClusterRegistry.hasInstance()) {
            if (!ClusterJobCoordinator.hasInstance()) {
                ClusterJobCoordinator.initialize(ClusterRegistry.getInstance().getStore());
            }

            const coordinator = ClusterJobCoordinator.getInstance();
            coordinator.setJobsProvider(() => this._serviceManager.getJobs());
            await coordinator.start();
        }

        await this._serviceManager.startAll();

        // If the consumer initialized a ClusterRegistry singleton in _initServices,
        // auto-register the ServiceManager and start the heartbeat after services
        // are up so the first tick shows a meaningful state.
        if (ClusterRegistry.hasInstance()) {
            const registry = ClusterRegistry.getInstance();
            registry.register(this._serviceManager);

            if (ClusterJobCoordinator.hasInstance()) {
                registry.register(ClusterJobCoordinator.getInstance());
            }

            await this._registerClusterPublishablesFromPlugins(registry);
            await registry.start();
        }

        // Plugin lifecycle hooks — fired after services and the cluster
        // registry are fully up.
        await this._fireLifecycleEvents('start');
    }

    /**
     * Register the shutdown handler (SIGINT/SIGTERM/exit): lifecycle stop
     * events, cluster registry and job coordinator, then all services.
     * @protected
     */
    protected _registerExitHook(): void {
        exitHook(async(callback): Promise<void> => {
            const timeout = new Promise<void>((resolve) => {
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
            } catch (e) {
                Logger.getLogger().error('BackendApp::start::exitHook: Error during shutdown:', e);
                console.trace();
            } finally {
                callback();
            }
        });
    }

    /**
     * Fire `OnBackendLifecycleEvent.onStart` / `onStop` on every registered
     * plugin event. Errors in individual hooks are logged but do not abort
     * the lifecycle.
     * @param {'start'|'stop'} phase
     * @private
     */
    private async _fireLifecycleEvents(phase: 'start' | 'stop'): Promise<void> {
        if (!PluginManager.hasInstance()) {
            return;
        }

        const events = PluginManager.getInstance().getAllEvents(OnBackendLifecycleEvent);

        for (const event of events) {
            try {
                if (phase === 'start') {
                    // sequential by design — earlier plugins may set up state later ones depend on
                    // eslint-disable-next-line no-await-in-loop
                    await event.onStart();
                } else {
                    // eslint-disable-next-line no-await-in-loop
                    await event.onStop();
                }
            } catch (err) {
                Logger.getLogger().error(`BackendApp::lifecycle::${phase}: plugin event ${event.getName()} failed`, err);
            }
        }
    }

    /**
     * Return the service manager
     * @return {ServiceManager}
     */
    public getServiceManager(): ServiceManager {
        return this._serviceManager;
    }

}