import { ConfigOptions } from 'figtree-schemas';
import { ObjectSchema, Schema, SchemaErrors } from 'vts';
export declare class Config<T extends ConfigOptions = ConfigOptions> {
    static readonly DEFAULT_CONFIG_FILE = "config.json";
    static readonly DEFAULT_DIR: string;
    static readonly PLUGIN_CONFIG_KEY = "plugin_config";
    protected static _instance: Config;
    static getInstance(): Config;
    protected _schema: ObjectSchema<any> | null;
    private _appName;
    private _appTitle;
    protected _config: T | null;
    protected _pluginConfig: Record<string, unknown>;
    protected constructor(schema: ObjectSchema<any>);
    setAppName(name: string): void;
    getAppName(): string | null;
    setAppTitle(title: string): void;
    getAppTitle(): string;
    set(aConfig: T | null): void;
    get(): T | null;
    protected _loadEnvFile(envfile?: string): Promise<void>;
    load(configFile?: string | null, useEnv?: boolean): Promise<T | null>;
    protected _extractPluginConfig(fileConfig: unknown): boolean;
    getPluginConfig<C = unknown>(key: string): C | undefined;
    getPluginConfigKeys(): string[];
    validatePluginConfig(key: string, schema: Schema<unknown>, errors: SchemaErrors): boolean;
    protected _loadEnv(config: T | null): T | null;
    protected _setDefaults(config: T | null): T | null;
}
