import {ConfigOptions, SchemaConfigOptions} from 'figtree-schemas';
import path from 'path';
import dotenv from 'dotenv';
import {ObjectSchema, Schema, SchemaErrors} from 'vts';
import {FileHelper} from '../Utils/FileHelper.js';

/**
 * Config
 * @template T - Config options
 */
export class Config<T extends ConfigOptions = ConfigOptions> {

    /**
     * DEFAULTS
     */
    public static readonly DEFAULT_CONFIG_FILE = 'config.json';
    public static readonly DEFAULT_DIR = path.join('/', 'var', 'lib');

    /**
     * Top-level config key that holds the plugin sections
     * (`{"plugin_config": {"<key>": {...}}}`). It is taken out before the host
     * schema validates the file, so host schemas do not need to know it; each
     * section is validated against the plugin's schema once the plugins are
     * loaded (see `IConfigSchemaProvider`). A host schema that declares the key
     * itself keeps validating it.
     */
    public static readonly PLUGIN_CONFIG_KEY = 'plugin_config';

    /**
     * instance
     * @protected
     */
    protected static _instance: Config;

    /**
     * Return the Config instance
     * @return {Config}
     */
    public static getInstance(): Config {
        if (!Config._instance) {
            Config._instance = new Config<ConfigOptions>(SchemaConfigOptions);
        }

        return Config._instance;
    }

    /**
     * Schema for config
     * @protected
     */
    protected _schema: ObjectSchema<any> | null = null;

    /**
     * App name
     * @private
     */
    private _appName: string | null = null;

    /**
     * App title
     * @private
     */
    private _appTitle: string = '';

    /**
     * global config
     * @private
     */
    protected _config: T | null = null;

    /**
     * Plugin config sections by key (unvalidated until BackendApp checks them)
     * @protected
     */
    protected _pluginConfig: Record<string, unknown> = {};

    /**
     * constructor
     * @param {ObjectSchema} schema
     * @private
     */
    protected constructor(schema: ObjectSchema<any>) {
        this._schema = schema;
    }

    /**
     * Set App name
     * @param {string} name
     */
    public setAppName(name: string): void {
        this._appName = name;
    }

    /**
     * Get App name
     * @return {string|null}
     */
    public getAppName(): string | null {
        return this._appName;
    }

    /**
     * Set app title
     * @param {string} title
     */
    public setAppTitle(title: string): void {
        this._appTitle = title;
    }

    /**
     * Get app title
     * @return {string}
     */
    public getAppTitle(): string {
        return this._appTitle;
    }

    /**
     * Set a config
     * @param {T|null} aConfig
     */
    public set(aConfig: T | null): void {
        this._config = aConfig;
    }

    /**
     * Get a config
     * @return {T|null}
     */
    public get(): T | null {
        return this._config;
    }

    /**
     * Load an env file and map all to process.env
     * @param {string} envfile
     * @protected
     */
    protected async _loadEnvFile(envfile = '.env'): Promise<void> {
        try {
            if (await FileHelper.fileExist(envfile)) {
                dotenv.config({ path: envfile });
                console.log('Config::_loadEnv: .env loaded into process.env');
            } else {
                console.log('Config::_loadEnv: .env file not found, skipping');
            }
        } catch (_err) {
            console.log('Config::_loadEnv: dotenv not installed, skipping .env');
        }
    }

    /**
     * Load a config by config file
     * @param {string} configFile
     * @param {boolean} useEnv
     */
    public async load(
        configFile: string | null = null,
        useEnv: boolean = false
    ): Promise<T | null> {
        let config: T | null = null;

        if (configFile) {
            try {
                const rawdata = await FileHelper.fileRead(configFile);

                console.log(`Config::load: Load json-file: ${configFile}`);

                const fileConfig = JSON.parse(rawdata);
                const errors: SchemaErrors = [];

                if (!this._extractPluginConfig(fileConfig)) {
                    return null;
                }

                if (this._schema instanceof ObjectSchema) {
                    if (!this._schema.validate(fileConfig, errors)) {
                        console.error('Config::load: Config file error:');
                        console.error(JSON.stringify(errors, null, 2));

                        return null;
                    }
                } else {
                    console.error('Config::load: Config schema is not set!');

                    return null;
                }

                config = fileConfig as T;
            } catch (err) {
                console.error(err);
                return null;
            }
        }

        // -------------------------------------------------------------------------------------------------------------

        if (useEnv) {
            config = this._loadEnv(config);
        }

        // -------------------------------------------------------------------------------------------------------------

        config = this._setDefaults(config);

        if (config) {
            this.set(config);
        }

        return config;
    }

    /**
     * Take the plugin sections out of the parsed config file. Removes the key
     * from `fileConfig` unless the host schema declares it.
     * @param {unknown} fileConfig
     * @return {boolean} false when the plugin config is not an object
     * @protected
     */
    protected _extractPluginConfig(fileConfig: unknown): boolean {
        this._pluginConfig = {};

        if (fileConfig === null || typeof fileConfig !== 'object' || !(Config.PLUGIN_CONFIG_KEY in fileConfig)) {
            return true;
        }

        const record = fileConfig as Record<string, unknown>;
        const section = record[Config.PLUGIN_CONFIG_KEY];

        if (section === null || typeof section !== 'object' || Array.isArray(section)) {
            console.error(`Config::load: "${Config.PLUGIN_CONFIG_KEY}" must be an object with one entry per plugin`);
            return false;
        }

        this._pluginConfig = {...section as Record<string, unknown>};

        const hostDeclaresKey = this._schema instanceof ObjectSchema && Config.PLUGIN_CONFIG_KEY in this._schema._schemaItems;

        if (!hostDeclaresKey) {
            delete record[Config.PLUGIN_CONFIG_KEY];
        }

        return true;
    }

    /**
     * Return the config section of a plugin (`plugin_config.<key>`).
     * `BackendApp` validates it against the plugin's schema right after the
     * plugins are loaded; before that the value is unvalidated.
     * @param {string} key
     * @return {C|undefined}
     */
    public getPluginConfig<C = unknown>(key: string): C | undefined {
        return this._pluginConfig[key] as C | undefined;
    }

    /**
     * Keys of all plugin config sections in the loaded file
     * @return {string[]}
     */
    public getPluginConfigKeys(): string[] {
        return Object.keys(this._pluginConfig);
    }

    /**
     * Validate a plugin config section against a schema
     * @param {string} key
     * @param {Schema} schema
     * @param {SchemaErrors} errors
     * @return {boolean}
     */
    public validatePluginConfig(key: string, schema: Schema<unknown>, errors: SchemaErrors): boolean {
        return schema.validate(this._pluginConfig[key], errors);
    }

    /**
     * _loadEnv
     * @param config
     * @protected
     */
    protected _loadEnv(config: T | null): T | null {
        return config;
    }

    /**
     * _setDefaults
     * @param config
     * @protected
     */
    protected _setDefaults(config: T | null): T | null {
        return config;
    }

}