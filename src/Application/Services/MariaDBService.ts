import {ConfigBackendOptions, ConfigDbOptionsMySql, SchemaConfigDbOptionsMySql, ServiceImportance, ServiceStatus} from 'figtree-schemas';
import type {DataSourceOptions} from 'typeorm';
import {ClusterMutex} from '../../Cluster/ClusterMutex.js';
import {Config} from '../../Config/Config.js';
import {DBHelper} from '../../Db/MariaDb/DBHelper.js';
import {DbSetupStateRepository} from '../../Db/MariaDb/Defaults/Repository/DbSetupStateRepository.js';
import {DBEntityContributions, DBEntityProviders, mixedListToArray} from './MariaDBService/DBEntityProviders.js';
import {DBLoaderType} from './MariaDBService/DBLoader.js';
import {Logger} from '../../Logger/Logger.js';
import {PluginManager} from '../../Plugins/PluginManager.js';
import {ServiceAbstract} from '../../Service/ServiceAbstract.js';
import {ServiceError} from '../../Service/ServiceError.js';
import {StringHelper} from '../../Utils/StringHelper.js';
import {DBSetupHook} from './MariaDBService/DBSetupHook.js';

/**
 * Auto-baseline descriptor for pre-existing (pre-migration) schemas.
 *
 * When set, the initial migration is stamped as already applied for databases
 * whose schema was created by a former `synchronize: true` (the legacy table
 * exists but the `migrations` table does not yet), so migrations can be adopted
 * without recreating the schema.
 */
export type MariaDBServiceBaseline = {
    legacyTable: string;
    migrationName: string;
    timestamp: number;
};

/**
 * Maria DB Service Options
 */
export type MariaDBServiceOptions = {
    migrationsRun?: boolean;
    synchronize?: boolean;
    baseline?: MariaDBServiceBaseline;
    /**
     * In a cluster (a cluster SharedStore is set up): connect, run the migrations and the setup hooks under the
     * cluster mutex `figtree:db-setup:<service name>`, so exactly one worker migrates at a time and the others
     * start once nothing is pending (their own migration run is then a no-op). Without a cluster nothing changes.
     * Default true.
     */
    clusterLock?: boolean;
    /**
     * How long a worker waits for the database setup of another worker (ms). Default 30 minutes.
     */
    clusterLockMaxWaitMs?: number;
    /**
     * Connection charset / collation. Default `utf8mb4_unicode_ci` (`MariaDBService.DEFAULT_CHARSET`), set explicitly
     * instead of relying on the driver default (mysql2 3.x defaults to utf8mb4, older stacks connected with utf8mb3
     * and rejected 4-byte characters such as emoji with `ER_TRUNCATED_WRONG_VALUE_FOR_FIELD`).
     */
    charset?: string;
};

/**
 * Maria DB Service
 */
export class MariaDBService extends ServiceAbstract {

    /**
     * Name of mariadb service
     */
    public static NAME = 'mariadb';

    /**
     * Default wait for the database setup of another worker (ms)
     */
    public static readonly CLUSTER_LOCK_MAX_WAIT_MS = 30 * 60 * 1000;

    /**
     * Default connection charset (full UTF-8)
     */
    public static readonly DEFAULT_CHARSET = 'utf8mb4_unicode_ci';

    /**
     * Importance
     */
    protected readonly _importance: ServiceImportance = ServiceImportance.Important;

    /**
     * Loader
     * @protected
     */
    protected _loader: DBLoaderType;

    /**
     * setup hooks
     * @protected
     */
    protected _setupHooks: DBSetupHook[] = [];

    /**
     * options
     * @protected
     */
    protected _options: MariaDBServiceOptions;

    /**
     * Constructor
     * @param {DBLoaderType} loader
     * @param {[string]} serviceName
     * @param {[string[]]} serviceDependencies
     * @param {MariaDBServiceOptions} options
     * @param {DBSetupHook[]} setupHooks
     */
    public constructor(loader: DBLoaderType, serviceName?: string, serviceDependencies?: string[], options?: MariaDBServiceOptions, setupHooks?: DBSetupHook[]) {
        super(serviceName ?? MariaDBService.NAME, serviceDependencies);
        this._loader = loader;

        this._options = options ?? { migrationsRun: true, synchronize: true };

        if (setupHooks) {
            this._setupHooks = setupHooks;
        }
    }

    /**
     * Register a setup hook
     * @param {DBSetupHook} hook
     */
    public registerSetupHook(hook: DBSetupHook): void {
        this._setupHooks.push(hook);
    }

    /**
     * run setup hooks
     * @param {DBSetupHook[]} hooks host hooks plus plugin hooks; defaults to the host hooks
     * @protected
     */
    protected async _runSetupHooks(hooks: DBSetupHook[] = this._setupHooks): Promise<void> {
        const repo = DbSetupStateRepository.getInstance();

        // sequential by design — hooks have ordering requirements and check/write applied state
        /* eslint-disable no-await-in-loop */
        for (const hook of hooks) {
            if (hook.mode === 'once') {
                const applied = await repo.isApplied(hook.id);
                if (applied) {continue;}

                Logger.getLogger().info(`Running once-hook: ${hook.id}`, { class: 'MariaDBService' });
                await hook.run();
                await repo.markApplied(hook.id);

            } else if (hook.mode === 'always') {
                Logger.getLogger().info(`Running always-hook: ${hook.id}`, { class: 'MariaDBService' });
                await hook.run();
            }
        }
        /* eslint-enable no-await-in-loop */
    }

    /**
     * TypeORM options of the connection
     * @param {ConfigDbOptionsMySql} mysql
     * @param {DataSourceOptions['entities']} entities
     * @param {DataSourceOptions['migrations']} migrations
     * @return {DataSourceOptions}
     * @protected
     */
    protected _getDataSourceOptions(mysql: ConfigDbOptionsMySql, entities: DataSourceOptions['entities'], migrations: DataSourceOptions['migrations']): DataSourceOptions {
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
            // With a baseline configured, defer migrations out of
            // DataSource.initialize() so the legacy schema can be stamped
            // before any migration runs.
            migrationsRun: this._options.baseline ? false : this._options.migrationsRun ?? true,
            synchronize: this._options.synchronize ?? true,
        };
    }

    /**
     * Connect, run the migrations and the setup hooks
     * @param {ConfigDbOptionsMySql} mysql
     * @protected
     */
    protected async _setupDatabase(mysql: ConfigDbOptionsMySql): Promise<void> {
        const migrationsRun = this._options.migrationsRun ?? true;
        const baseline = this._options.baseline;
        const plugin = await this._getPluginContributions();

        let entities = await this._loader.loadEntities();
        let migrations = this._loader.loadMigrations();

        // without plugin contributions the host lists are passed on unchanged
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

    /**
     * Collect entities, migrations and setup hooks that plugins contribute to
     * this service via `IDBEntityProvider`. Empty without a plugin manager; a
     * failure is logged and treated as "no contributions".
     * @return {DBEntityContributions}
     * @protected
     */
    protected async _getPluginContributions(): Promise<DBEntityContributions> {
        const empty: DBEntityContributions = {entities: [], migrations: [], setupHooks: []};

        if (!PluginManager.hasInstance()) {
            return empty;
        }

        try {
            return await new DBEntityProviders().getContributions(this.getServiceName());
        } catch (err) {
            Logger.getLogger().warn('MariaDBService::_getPluginContributions: failed to load plugin DB contributions', err);
            return empty;
        }
    }

    /**
     * Host setup hooks followed by plugin setup hooks. A plugin hook whose id
     * is already taken is skipped: the applied state is stored per id, so a
     * duplicate would be treated as already applied.
     * @param {DBSetupHook[]} pluginHooks
     * @return {DBSetupHook[]}
     * @protected
     */
    protected _mergeSetupHooks(pluginHooks: DBSetupHook[]): DBSetupHook[] {
        const hooks = [...this._setupHooks];
        const ids = new Set(hooks.map((hook) => hook.id));

        for (const hook of pluginHooks) {
            if (ids.has(hook.id)) {
                Logger.getLogger().warn(
                    'MariaDBService::_mergeSetupHooks: skipping plugin setup hook "%s" — the id is already used',
                    hook.id
                );

                continue;
            }

            ids.add(hook.id);
            hooks.push(hook);
        }

        return hooks;
    }

    /**
     * Start the service
     */
    public override async start(): Promise<void> {
        this._inProcess = true;
        this._status = ServiceStatus.Progress;

        try {
            const tConfig = Config.getInstance().get() as ConfigBackendOptions;

            if (tConfig === null) {
                throw new ServiceError(
                    this.constructor.name,
                    'Config is null. Check your config file exists!'
                );
            }

            if (tConfig.db && tConfig.db.mysql && !SchemaConfigDbOptionsMySql.validate(tConfig.db.mysql, [])) {
                throw new ServiceError(
                    this.constructor.name,
                    'Configuration is invalid. Check your config file format and values.'
                );
            }

            if (tConfig.db.mysql === undefined) {
                throw new ServiceError(
                    this.constructor.name,
                    'Configuration for mysql/mariadb is not set. Check your config file format and values.'
                );
            }

            const mysql = tConfig.db.mysql;
            const setup = async(): Promise<void> => this._setupDatabase(mysql);

            if (this._options.clusterLock ?? true) {
                await ClusterMutex.runIfCluster(`figtree:db-setup:${this.getServiceName()}`, setup, {
                    maxWaitMs: this._options.clusterLockMaxWaitMs ?? MariaDBService.CLUSTER_LOCK_MAX_WAIT_MS
                });
            } else {
                await setup();
            }
        } catch (error) {
            this._status = ServiceStatus.Error;
            this._inProcess = false;

            this._statusMsg = StringHelper.sprintf(
                'MariaDBService::start: Error while connecting to the MariaDB: %e',
                error
            );

            Logger.getLogger().error(this._statusMsg);

            throw error;
        }

        this._statusMsg = '';
        this._status = ServiceStatus.Success;
        this._inProcess = false;
    }

    /**
     * Liveness probe — issues a `SELECT 1` against the default
     * DataSource. Used by `ServiceManager`'s health monitor to flip the
     * service into Error if the database becomes unreachable while
     * the backend is running.
     *
     * `DBHelper.getDataSource()` internally reconnects via
     * `ensureInitialized()` (5×3s retry) on a stale DataSource, so a
     * brief blip caused by e.g. a `mysqldump` backup will recover
     * within the probe itself. Persistent failure → `false` → monitor
     * flips to Error → next tick calls `start()` again, which builds
     * a fresh DataSource via `DBHelper.init()`.
     *
     * @return {Promise<boolean>}
     */
    public override async healthCheck(): Promise<boolean> {
        try {
            const dataSource = await DBHelper.getDataSource();
            await dataSource.query('SELECT 1');

            return true;
        } catch (_error) {
            return false;
        }
    }

    /**
     * Stop the service
     */
    public override async stop(): Promise<void> {
        try {
            await DBHelper.closeAllSources();
        } catch (error) {
            this._status = ServiceStatus.Error;
            this._statusMsg = StringHelper.sprintf('MariaDBService::stop: Error stopping the MariaDB: %e', error);

            Logger.getLogger().error(this._statusMsg);
        } finally {
            this._status = ServiceStatus.None;
            this._inProcess = false;
        }
    }

}