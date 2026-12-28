/* eslint-disable max-classes-per-file */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ConfigOptions, DefaultArgs, ProviderEntry} from 'figtree-schemas';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {Schema, Vts} from 'vts';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {Config} from '../../../src/Config/Config.js';
import {ConfigBackend} from '../../../src/Config/ConfigBackend.js';
import {ConfigSchemaProviderType} from '../../../src/Config/ConfigSchemaProviderType.js';
import {IConfigSchemaProvider} from '../../../src/Config/IConfigSchemaProvider.js';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';

/**
 * Strict host schema: rejects unknown top-level keys
 */
const HostSchema = Vts.object({name: Vts.string()});

const HostSchemaWithPluginKey = Vts.object({name: Vts.string(), plugin_config: Vts.object({}, {objectSchema: {ignoreAdditionalItems: true}})});

class TestConfig extends Config<any> {

    public constructor(schema: typeof HostSchema | typeof HostSchemaWithPluginKey) {
        super(schema);
    }

}

class SchemaProvider implements IConfigSchemaProvider {

    public constructor(private readonly _key: string, private readonly _schema: Schema<unknown>, private readonly _required = false) {}

    public getName(): string {
        return `plugin-${this._key}`;
    }

    public getTitle(): string {
        return this.getName();
    }

    public getType(): string {
        return ConfigSchemaProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: this.getName(), title: this.getName()};
    }

    public getConfigKey(): string {
        return this._key;
    }

    public getConfigSchema(): Schema<unknown> {
        return this._schema;
    }

    public isConfigRequired(): boolean {
        return this._required;
    }

}

class SchemaOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, IConfigSchemaProvider> {

    public constructor(private readonly _providers: IConfigSchemaProvider[]) {
        super();
    }

    public getName(): string {
        return 'SchemaOnLoadEvent';
    }

    public async getProviders(): Promise<IConfigSchemaProvider[]> {
        return this._providers;
    }

}

class TestPluginManager extends PluginManager {

    public injectEvent(event: APluginEvent): void {
        this._events.set('test-plugin', [event]);
    }

    public static reset(): void {
        PluginManager._instance = null;
    }

}

class TestBackendApp extends BackendApp<DefaultArgs, ConfigOptions> {

    public constructor(private readonly _config: TestConfig) {
        super('plugin-config-test');
    }

    protected override _getConfigInstance(): ConfigBackend {
        return this._config as unknown as ConfigBackend;
    }

    public async validate(): Promise<void> {
        await this._validatePluginConfigs();
    }

}

let dir: string;

const writeConfig = async(content: unknown): Promise<string> => {
    const file = path.join(dir, `config-${Math.random().toString(36).slice(2)}.json`);
    await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};

beforeEach(async() => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-plugin-config-'));
    TestPluginManager.reset();
});

afterEach(async() => {
    await fs.rm(dir, {recursive: true, force: true});
    TestPluginManager.reset();
});

describe('Config.load with plugin_config', () => {

    it('sets the plugin sections aside, so a strict host schema still accepts the file', async() => {
        const config = new TestConfig(HostSchema);
        const loaded = await config.load(await writeConfig({name: 'app', plugin_config: {mail: {host: 'smtp'}}}));

        expect(loaded).toEqual({name: 'app'});
        expect(config.getPluginConfig('mail')).toEqual({host: 'smtp'});
        expect(config.getPluginConfigKeys()).toEqual(['mail']);
    });

    it('rejects a plugin_config that is not an object', async() => {
        const config = new TestConfig(HostSchema);

        expect(await config.load(await writeConfig({name: 'app', plugin_config: ['mail']}))).toBeNull();
    });

    it('keeps the key for a host schema that declares plugin_config itself', async() => {
        const config = new TestConfig(HostSchemaWithPluginKey);
        const loaded = await config.load(await writeConfig({name: 'app', plugin_config: {mail: {host: 'smtp'}}}));

        expect(loaded).toEqual({name: 'app', plugin_config: {mail: {host: 'smtp'}}});
        expect(config.getPluginConfig('mail')).toEqual({host: 'smtp'});
    });

    it('forgets the plugin sections of a previously loaded file', async() => {
        const config = new TestConfig(HostSchema);
        await config.load(await writeConfig({name: 'app', plugin_config: {mail: {}}}));
        await config.load(await writeConfig({name: 'app'}));

        expect(config.getPluginConfigKeys()).toEqual([]);
    });

});

describe('BackendApp plugin config validation', () => {

    const MailSchema = Vts.object({host: Vts.string()});

    const appWith = async(fileContent: unknown, ...providers: IConfigSchemaProvider[]): Promise<TestBackendApp> => {
        const config = new TestConfig(HostSchema);
        await config.load(await writeConfig(fileContent));
        new TestPluginManager('test').injectEvent(new SchemaOnLoadEvent(providers));
        return new TestBackendApp(config);
    };

    it('accepts a valid section', async() => {
        const app = await appWith({name: 'app', plugin_config: {mail: {host: 'smtp'}}}, new SchemaProvider('mail', MailSchema));

        await expect(app.validate()).resolves.toBeUndefined();
    });

    it('aborts on an invalid section and names it', async() => {
        const app = await appWith({name: 'app', plugin_config: {mail: {host: 25}}}, new SchemaProvider('mail', MailSchema));

        await expect(app.validate()).rejects.toThrow('plugin_config.mail (plugin "plugin-mail")');
    });

    it('aborts when a required section is missing, accepts a missing optional one', async() => {
        const required = await appWith({name: 'app'}, new SchemaProvider('mail', MailSchema, true));
        await expect(required.validate()).rejects.toThrow('plugin_config.mail: missing');

        const optional = await appWith({name: 'app'}, new SchemaProvider('mail', MailSchema));
        await expect(optional.validate()).resolves.toBeUndefined();
    });

    it('only reports a section that no plugin claims', async() => {
        const app = await appWith({name: 'app', plugin_config: {unknown: {x: 1}}});

        await expect(app.validate()).resolves.toBeUndefined();
    });

});