import { SchemaConfigDbOptionsMySql, ServiceImportance, ServiceStatus } from 'figtree-schemas';
import { ClusterMutex } from '../../Cluster/ClusterMutex.js';
import { Config } from '../../Config/Config.js';
import { DBHelper } from '../../Db/MariaDb/DBHelper.js';
import { DbSetupStateRepository } from '../../Db/MariaDb/Defaults/Repository/DbSetupStateRepository.js';
import { DBEntityProviders, mixedListToArray } from './MariaDBService/DBEntityProviders.js';
import { Logger } from '../../Logger/Logger.js';
import { PluginManager } from '../../Plugins/PluginManager.js';
import { ServiceAbstract } from '../../Service/ServiceAbstract.js';
import { ServiceError } from '../../Service/ServiceError.js';
import { StringHelper } from '../../Utils/StringHelper.js';
export class MariaDBService extends ServiceAbstract {
    static NAME = 'mariadb';
    static CLUSTER_LOCK_MAX_WAIT_MS = 30 * 60 * 1000;
    static DEFAULT_CHARSET = 'utf8mb4_unicode_ci';
    _importance = ServiceImportance.Important;
    _loader;
    _setupHooks = [];
    _options;
    constructor(loader, serviceName, serviceDependencies, options, setupHooks) {
        super(serviceName ?? MariaDBService.NAME, serviceDependencies);
        this._loader = loader;
        this._options = options ?? { migrationsRun: true, synchronize: true };
        if (setupHooks) {
            this._setupHooks = setupHooks;
        }
    }
    registerSetupHook(hook) {
        this._setupHooks.push(hook);
    }
    async _runSetupHooks(hooks = this._setupHooks) {
        const repo = DbSetupStateRepository.getInstance();
        for (const hook of hooks) {
            if (hook.mode === 'once') {
                const applied = await repo.isApplied(hook.id);
                if (applied) {
                    continue;
                }
                Logger.getLogger().info(`Running once-hook: ${hook.id}`, { class: 'MariaDBService' });
                await hook.run();
                await repo.markApplied(hook.id);
            }
            else if (hook.mode === 'always') {
                Logger.getLogger().info(`Running always-hook: ${hook.id}`, { class: 'MariaDBService' });
                await hook.run();
            }
        }
    }
    _getDataSourceOptions(mysql, entities, migrations) {
        return {
            type: 'mysql',
            host: mysql.host,
            port: mysql.port,
            username: mysql.username,
            password: mysql.password,
            database: mysql.database,
            charset: this._options.charset ?? MariaDBService.DEFAULT_CHARSET,
            entities: entities,
            migrations: migrations,
            migrationsRun: this._options.baseline ? false : this._options.migrationsRun ?? true,
            synchronize: this._options.synchronize ?? true,
        };
    }
    async _setupDatabase(mysql) {
        const migrationsRun = this._options.migrationsRun ?? true;
        const baseline = this._options.baseline;
        const plugin = await this._getPluginContributions();
        let entities = await this._loader.loadEntities();
        let migrations = this._loader.loadMigrations();
        if (plugin.entities.length > 0) {
            entities = [...new Set([...mixedListToArray(entities), ...plugin.entities])];
        }
        if (plugin.migrations.length > 0) {
            migrations = [...new Set([...mixedListToArray(migrations), ...plugin.migrations])];
        }
        await DBHelper.init(this._getDataSourceOptions(mysql, entities, migrations));
        if (baseline && migrationsRun) {
            await DBHelper.runMigrations(undefined, baseline);
        }
        await this._runSetupHooks(this._mergeSetupHooks(plugin.setupHooks));
    }
    async _getPluginContributions() {
        const empty = { entities: [], migrations: [], setupHooks: [] };
        if (!PluginManager.hasInstance()) {
            return empty;
        }
        try {
            return await new DBEntityProviders().getContributions(this.getServiceName());
        }
        catch (err) {
            Logger.getLogger().warn('MariaDBService::_getPluginContributions: failed to load plugin DB contributions', err);
            return empty;
        }
    }
    _mergeSetupHooks(pluginHooks) {
        const hooks = [...this._setupHooks];
        const ids = new Set(hooks.map((hook) => hook.id));
        for (const hook of pluginHooks) {
            if (ids.has(hook.id)) {
                Logger.getLogger().warn('MariaDBService::_mergeSetupHooks: skipping plugin setup hook "%s" — the id is already used', hook.id);
                continue;
            }
            ids.add(hook.id);
            hooks.push(hook);
        }
        return hooks;
    }
    async start() {
        this._inProcess = true;
        this._status = ServiceStatus.Progress;
        try {
            const tConfig = Config.getInstance().get();
            if (tConfig === null) {
                throw new ServiceError(this.constructor.name, 'Config is null. Check your config file exists!');
            }
            if (tConfig.db && tConfig.db.mysql && !SchemaConfigDbOptionsMySql.validate(tConfig.db.mysql, [])) {
                throw new ServiceError(this.constructor.name, 'Configuration is invalid. Check your config file format and values.');
            }
            if (tConfig.db.mysql === undefined) {
                throw new ServiceError(this.constructor.name, 'Configuration for mysql/mariadb is not set. Check your config file format and values.');
            }
            const mysql = tConfig.db.mysql;
            const setup = async () => this._setupDatabase(mysql);
            if (this._options.clusterLock ?? true) {
                await ClusterMutex.runIfCluster(`figtree:db-setup:${this.getServiceName()}`, setup, {
                    maxWaitMs: this._options.clusterLockMaxWaitMs ?? MariaDBService.CLUSTER_LOCK_MAX_WAIT_MS
                });
            }
            else {
                await setup();
            }
        }
        catch (error) {
            this._status = ServiceStatus.Error;
            this._inProcess = false;
            this._statusMsg = StringHelper.sprintf('MariaDBService::start: Error while connecting to the MariaDB: %e', error);
            Logger.getLogger().error(this._statusMsg);
            throw error;
        }
        this._statusMsg = '';
        this._status = ServiceStatus.Success;
        this._inProcess = false;
    }
    async healthCheck() {
        try {
            const dataSource = await DBHelper.getDataSource();
            await dataSource.query('SELECT 1');
            return true;
        }
        catch (_error) {
            return false;
        }
    }
    async stop() {
        try {
            await DBHelper.closeAllSources();
        }
        catch (error) {
            this._status = ServiceStatus.Error;
            this._statusMsg = StringHelper.sprintf('MariaDBService::stop: Error stopping the MariaDB: %e', error);
            Logger.getLogger().error(this._statusMsg);
        }
        finally {
            this._status = ServiceStatus.None;
            this._inProcess = false;
        }
    }
}
//# sourceMappingURL=MariaDBService.js.map