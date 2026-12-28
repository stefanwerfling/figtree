/* eslint-disable max-classes-per-file */
import {ProviderEntry} from 'figtree-schemas';
import {DataSourceOptions, EntitySchema, MixedList} from 'typeorm';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {DBLoader} from '../../../../src/Application/Services/MariaDBService/DBLoader.js';
import {DBEntityProviders} from '../../../../src/Application/Services/MariaDBService/DBEntityProviders.js';
import {DBEntityProviderType} from '../../../../src/Application/Services/MariaDBService/DBEntityProviderType.js';
import {DBSetupHook} from '../../../../src/Application/Services/MariaDBService/DBSetupHook.js';
import {
    DBEntityItem,
    DBMigrationItem,
    IDBEntityProvider
} from '../../../../src/Application/Services/MariaDBService/IDBEntityProvider.js';
import {MariaDBService} from '../../../../src/Application/Services/MariaDBService.js';
import {Config} from '../../../../src/Config/Config.js';
import {DBHelper} from '../../../../src/Db/MariaDb/DBHelper.js';
import {DbSetupStateRepository} from '../../../../src/Db/MariaDb/Defaults/Repository/DbSetupStateRepository.js';
import {APluginEvent} from '../../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../../src/Provider/AProviderOnLoadEvent.js';

const entity = (name: string): EntitySchema => new EntitySchema({name: name, columns: {id: {type: Number, primary: true}}});

class HostMigration1700000000000 {}
class PluginMigration1700000000001 {}

type ProviderSpec = {
    name: string;
    entities?: MixedList<DBEntityItem>;
    migrations?: MixedList<DBMigrationItem>;
    setupHooks?: DBSetupHook[];
    target?: string;
    fail?: boolean;
};

/**
 * DB entity provider built from a spec
 */
class FakeDBEntityProvider implements IDBEntityProvider {

    public constructor(private readonly _spec: ProviderSpec) {}

    public getName(): string {
        return this._spec.name;
    }

    public getTitle(): string {
        return this._spec.name;
    }

    public getType(): string {
        return DBEntityProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: this._spec.name, title: this._spec.name};
    }

    public async getEntities(): Promise<MixedList<DBEntityItem>> {
        if (this._spec.fail) {
            throw new Error('broken plugin');
        }

        return this._spec.entities ?? [];
    }

    public getMigrations(): MixedList<DBMigrationItem> | undefined {
        return this._spec.migrations;
    }

    public getSetupHooks(): DBSetupHook[] {
        return this._spec.setupHooks ?? [];
    }

    public getTargetService(): string {
        return this._spec.target ?? 'mariadb';
    }

}

/**
 * On-load event exposing a fixed provider list
 */
class FakeOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, IDBEntityProvider> {

    public constructor(private readonly _providers: IDBEntityProvider[]) {
        super();
    }

    public getName(): string {
        return 'FakeOnLoadEvent';
    }

    public async getProviders(): Promise<IDBEntityProvider[]> {
        return this._providers;
    }

}

/**
 * PluginManager that accepts injected events
 */
class TestPluginManager extends PluginManager {

    public injectEvent(event: APluginEvent): void {
        const list = this._events.get('test-plugin') ?? [];
        list.push(event);
        this._events.set('test-plugin', list);
    }

    public static reset(): void {
        PluginManager._instance = null;
    }

}

const withProviders = (...specs: ProviderSpec[]): void => {
    new TestPluginManager('test').injectEvent(new FakeOnLoadEvent(specs.map((s) => new FakeDBEntityProvider(s))));
};

const noop = async(): Promise<void> => Promise.resolve();
const hook = (id: string, run: () => Promise<void> = noop): DBSetupHook => ({id: id, mode: 'always', run: run});

describe('DBEntityProviders', () => {

    beforeEach(() => {
        TestPluginManager.reset();
    });

    afterEach(() => {
        TestPluginManager.reset();
    });

    it('merges contributions of all providers in registration order', async() => {
        const a = entity('a');
        const b = entity('b');
        const c = entity('c');
        withProviders(
            {name: 'p1', entities: [a], migrations: [PluginMigration1700000000001], setupHooks: [hook('p1')]},
            {name: 'p2', entities: {b: b, c: c}}
        );

        const result = await new DBEntityProviders().getContributions('mariadb');

        expect(result.entities).toEqual([a, b, c]);
        expect(result.migrations).toEqual([PluginMigration1700000000001]);
        expect(result.setupHooks.map((h) => h.id)).toEqual(['p1']);
    });

    it('only returns providers that target the given service', async() => {
        const main = entity('main');
        const stats = entity('stats');
        withProviders({name: 'p1', entities: [main]}, {name: 'p2', entities: [stats], target: 'stats-db'});

        expect((await new DBEntityProviders().getContributions('mariadb')).entities).toEqual([main]);
        expect((await new DBEntityProviders().getContributions('stats-db')).entities).toEqual([stats]);
    });

    it('skips a provider that throws and keeps the others', async() => {
        const ok = entity('ok');
        withProviders({name: 'broken', fail: true}, {name: 'p2', entities: [ok]});

        expect((await new DBEntityProviders().getContributions('mariadb')).entities).toEqual([ok]);
    });

});

describe('MariaDBService with plugin DB contributions', () => {

    const hostEntity = entity('host');
    let initOptions: DataSourceOptions | undefined;

    class HostLoader extends DBLoader {

        public static override async loadEntities(): Promise<MixedList<DBEntityItem>> {
            return [hostEntity];
        }

        public static override loadMigrations(): MixedList<DBMigrationItem> {
            return [HostMigration1700000000000];
        }

    }

    const loader = HostLoader;

    beforeEach(() => {
        TestPluginManager.reset();
        initOptions = undefined;

        vi.spyOn(Config, 'getInstance').mockReturnValue({
            get: () => ({db: {mysql: {host: 'localhost', port: 3306, username: 'u', password: 'p', database: 'd'}}})
        } as unknown as Config);

        vi.spyOn(DBHelper, 'init').mockImplementation(async(options) => {
            initOptions = options;
        });

        vi.spyOn(DbSetupStateRepository, 'getInstance').mockReturnValue({
            isApplied: async() => false,
            markApplied: noop
        } as unknown as DbSetupStateRepository);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        TestPluginManager.reset();
    });

    it('adds plugin entities and migrations to the host lists', async() => {
        const pluginEntity = entity('plugin');
        withProviders({name: 'p1', entities: [pluginEntity, hostEntity], migrations: [PluginMigration1700000000001]});

        await new MariaDBService(loader, undefined, undefined, {clusterLock: false}).start();

        // duplicates (hostEntity) are removed, host entries come first
        expect(initOptions?.entities).toEqual([hostEntity, pluginEntity]);
        expect(initOptions?.migrations).toEqual([HostMigration1700000000000, PluginMigration1700000000001]);
    });

    it('passes the host lists unchanged without a plugin manager', async() => {
        const hostEntities = {host: hostEntity};

        class ObjectListLoader extends DBLoader {

            public static override async loadEntities(): Promise<MixedList<DBEntityItem>> {
                return hostEntities;
            }

            public static override loadMigrations(): undefined {
                return undefined;
            }

        }

        const svc = new MariaDBService(ObjectListLoader, undefined, undefined, {clusterLock: false});

        await svc.start();

        expect(initOptions?.entities).toBe(hostEntities);
        expect(initOptions?.migrations).toBeUndefined();
    });

    it('runs plugin setup hooks after the host hooks and skips duplicate ids', async() => {
        const order: string[] = [];
        const run = (label: string): () => Promise<void> => async(): Promise<void> => {
            order.push(label);
        };

        withProviders({name: 'p1', setupHooks: [hook('host-seed', run('plugin-duplicate')), hook('plugin-seed', run('plugin'))]});

        await new MariaDBService(loader, undefined, undefined, {clusterLock: false}, [hook('host-seed', run('host'))]).start();

        expect(order).toEqual(['host', 'plugin']);
    });

    it('does not keep plugin hooks across restarts (no duplicate runs)', async() => {
        const runs: string[] = [];
        withProviders({name: 'p1', setupHooks: [hook('plugin-seed', async() => {
            runs.push('plugin');
        })]});

        const svc = new MariaDBService(loader, undefined, undefined, {clusterLock: false});
        await svc.start();
        await svc.start();

        expect(runs).toEqual(['plugin', 'plugin']);
    });

});