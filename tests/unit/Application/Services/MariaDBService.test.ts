import {DataSource} from 'typeorm';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DBHelper} from '../../../../src/Db/MariaDb/DBHelper.js';
import {DBLoader} from '../../../../src/Application/Services/MariaDBService/DBLoader.js';
import {MariaDBService} from '../../../../src/Application/Services/MariaDBService.js';
import {ClusterRegistry} from '../../../../src/Cluster/ClusterRegistry.js';
import {Config} from '../../../../src/Config/Config.js';
import {IPCSharedStore} from '../../../../src/SharedStore/IPCSharedStore.js';

/**
 * Minimal DBLoader stub — `healthCheck()` never touches the loader,
 * but the constructor requires one.
 */
class StubLoader extends DBLoader {

    public static override async loadEntities(): Promise<[]> {
        return [];
    }

    public static override loadMigrations(): [] {
        return [];
    }

}

const stubLoader = StubLoader;

describe('MariaDBService.healthCheck', () => {

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns true when SELECT 1 succeeds', async() => {
        const fakeDs = {
            query: vi.fn().mockResolvedValue([{1: 1}])
        } as unknown as DataSource;
        vi.spyOn(DBHelper, 'getDataSource').mockResolvedValue(fakeDs);

        const svc = new MariaDBService(stubLoader);

        await expect(svc.healthCheck()).resolves.toBe(true);
        expect(fakeDs.query).toHaveBeenCalledWith('SELECT 1');
    });

    it('returns false when getDataSource() rejects', async() => {
        vi.spyOn(DBHelper, 'getDataSource').mockRejectedValue(new Error('ECONNREFUSED'));

        const svc = new MariaDBService(stubLoader);

        await expect(svc.healthCheck()).resolves.toBe(false);
    });

    it('returns false when query() rejects', async() => {
        const fakeDs = {
            query: vi.fn().mockRejectedValue(new Error('connection lost'))
        } as unknown as DataSource;
        vi.spyOn(DBHelper, 'getDataSource').mockResolvedValue(fakeDs);

        const svc = new MariaDBService(stubLoader);

        await expect(svc.healthCheck()).resolves.toBe(false);
    });

});
describe('MariaDBService cluster lock', () => {

    const config = {
        db: {mysql: {host: 'localhost', port: 3306, username: 'u', password: 'p', database: 'd'}}
    };

    afterEach(() => {
        vi.restoreAllMocks();
        (ClusterRegistry as any)._instance = null;
    });

    const prepare = (): string[] => {
        const order: string[] = [];

        vi.spyOn(Config, 'getInstance').mockReturnValue({get: () => config} as unknown as Config);
        vi.spyOn(DBHelper, 'init').mockImplementation(async() => {
            order.push('init:start');
            await new Promise((resolve) => {
                setTimeout(resolve, 30);
            });
            order.push('init:end');
        });

        return order;
    };

    it('runs the database setup of two workers one after another', async() => {
        const store = new IPCSharedStore();
        await store.init();
        ClusterRegistry.initialize(store);

        const order = prepare();
        const a = new MariaDBService(stubLoader, undefined, undefined, {migrationsRun: true, synchronize: false});
        const b = new MariaDBService(stubLoader, undefined, undefined, {migrationsRun: true, synchronize: false});

        await Promise.all([a.start(), b.start()]);

        expect(order).toEqual(['init:start', 'init:end', 'init:start', 'init:end']);
    });

    it('does not lock without a cluster store', async() => {
        const order = prepare();
        const a = new MariaDBService(stubLoader, undefined, undefined, {migrationsRun: true, synchronize: false});
        const b = new MariaDBService(stubLoader, undefined, undefined, {migrationsRun: true, synchronize: false});

        await Promise.all([a.start(), b.start()]);

        expect(order).toEqual(['init:start', 'init:start', 'init:end', 'init:end']);
    });

    it('does not lock with clusterLock false', async() => {
        const store = new IPCSharedStore();
        await store.init();
        ClusterRegistry.initialize(store);

        const order = prepare();
        const opts = {migrationsRun: true, synchronize: false, clusterLock: false};

        await Promise.all([
            new MariaDBService(stubLoader, undefined, undefined, opts).start(),
            new MariaDBService(stubLoader, undefined, undefined, opts).start()
        ]);

        expect(order).toEqual(['init:start', 'init:start', 'init:end', 'init:end']);
    });

});