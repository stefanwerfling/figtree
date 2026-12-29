/* eslint-disable max-classes-per-file */
import {createConnection} from 'mysql2/promise';
import {Column, type DataSourceOptions, Entity} from 'typeorm';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {DBBaseEntityId} from '../../../src/Db/MariaDb/DBBaseEntityId.js';
import {DBHelper} from '../../../src/Db/MariaDb/DBHelper.js';
import {DBRepository} from '../../../src/Db/MariaDb/DBRepository.js';
import {DbSetupState} from '../../../src/Db/MariaDb/Defaults/Entities/DbSetupState.js';
import {HttpSession} from '../../../src/Db/MariaDb/Defaults/Entities/HttpSession.js';
import {CreateTableDbSetupState0000000000001} from '../../../src/Db/MariaDb/Defaults/Migrations/DbSetupState/1-C.js';
import {CreateTableHttpSession0000000000002} from '../../../src/Db/MariaDb/Defaults/Migrations/HttpSession/1-C.js';
import {DbSetupStateRepository} from '../../../src/Db/MariaDb/Defaults/Repository/DbSetupStateRepository.js';
import {HttpSessionRepository} from '../../../src/Db/MariaDb/Defaults/Repository/HttpSessionRepository.js';
import {MariaDBService} from '../../../src/Application/Services/MariaDBService.js';
import {DBLoader} from '../../../src/Application/Services/MariaDBService/DBLoader.js';
import {BoolTransformer} from '../../../src/Db/MariaDb/Transformers/BoolTransformer.js';
import {mariaDbTestOptions, SKIP_MARIADB} from '../../helpers/mariadb.js';

/**
 * Entity on the id base class with a value transformer
 */
@Entity({name: 'ft_test_item'})
class TestItem extends DBBaseEntityId {

    @Column({type: 'varchar', length: 64})
    public name!: string;

    @Column({type: 'tinyint', transformer: new BoolTransformer(), default: 0})
    public active!: boolean;

}

class TestItemRepository extends DBRepository<TestItem> {

    public static REGISTER_NAME = 'ft_test_item';

    public static getInstance(): TestItemRepository {
        return super.getSingleInstance(TestItem);
    }

}

/**
 * Exposes the connection options the service builds
 */
class OptionsMariaDBService extends MariaDBService {

    public options(): DataSourceOptions {
        const {host, port, username, password, database} = mariaDbTestOptions();

        return this._getDataSourceOptions({host: host, port: port, username: username, password: password, database: database}, [], []);
    }

}

/**
 * Real MariaDB: the default entities, migrations and repositories of figtree
 * on the installed typeorm / mysql2.
 */
describe.skipIf(SKIP_MARIADB)('MariaDB (typeorm + mysql2)', () => {

    beforeAll(async() => {
        const options = mariaDbTestOptions();
        const conn = await createConnection({host: options.host, port: options.port, user: options.username, password: options.password});
        await conn.query(`DROP DATABASE IF EXISTS \`${options.database}\``);
        await conn.query(`CREATE DATABASE \`${options.database}\``);
        await conn.end();

        // migrations build the default tables, synchronize adds the test entity
        await DBHelper.init({
            ...mariaDbTestOptions(),
            entities: [HttpSession, DbSetupState, TestItem],
            migrations: [CreateTableDbSetupState0000000000001, CreateTableHttpSession0000000000002],
            migrationsRun: true,
            synchronize: false
        });

        const dataSource = await DBHelper.getDataSource();
        await dataSource.getRepository(TestItem).query('CREATE TABLE `ft_test_item` (`id` int NOT NULL AUTO_INCREMENT, `name` varchar(64) NOT NULL, `active` tinyint NOT NULL DEFAULT 0, PRIMARY KEY (`id`)) ENGINE=InnoDB');
    }, 60_000);

    afterAll(async() => {
        await DBHelper.closeAllSources();
    });

    it('the migrated schema matches the entities (synchronize has nothing to change)', async() => {
        const dataSource = await DBHelper.getDataSource();
        const pending = await dataSource.driver.createSchemaBuilder().log();

        // Known no-op: with the `mysql` driver type typeorm compares MariaDB's `CURRENT_TIMESTAMP()` with its own
        // `CURRENT_TIMESTAMP` and re-states the identical column definition (DDL and rows stay unchanged).
        const noop = 'ALTER TABLE `db_setup_state` CHANGE `appliedAt` `appliedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP';

        expect(pending.upQueries.map((q) => q.query).filter((q) => q !== noop)).toEqual([]);
    });

    it('a restart with synchronize: true keeps the sessions and their unid', async() => {
        const repo = HttpSessionRepository.getInstance();
        const user = '22222222-2222-2222-2222-222222222222';
        await repo.write('sid-sync-1', user, '{"s":1}', 9_000);
        await repo.write('sid-sync-2', user, '{"s":2}', 9_000);
        const unid = (await repo.findValid('sid-sync-1', 0))?.unid;

        await DBHelper.init({
            ...mariaDbTestOptions(),
            entities: [HttpSession, DbSetupState, TestItem],
            migrations: [CreateTableDbSetupState0000000000001, CreateTableHttpSession0000000000002],
            migrationsRun: true,
            synchronize: true
        });

        const row = await repo.findValid('sid-sync-1', 0);
        expect(row?.data).toBe('{"s":1}');
        expect(row?.unid).toBe(unid);
        expect(unid).toMatch(/^[0-9a-f-]{36}$/u);
        expect(await repo.removeByUser(user)).toBe(2);
    });

    it('runs both migrations exactly once', async() => {
        const dataSource = await DBHelper.getDataSource();
        const rows = await dataSource.query('SELECT `name` FROM `migrations` ORDER BY `timestamp`');

        expect(rows.map((r: {name: string;}) => r.name)).toEqual(['CreateTableDbSetupState0000000000001', 'CreateTableHttpSession0000000000002']);
    });

    it('HttpSessionRepository: write, find valid, extend, expire, remove by user', async() => {
        const repo = HttpSessionRepository.getInstance();
        const user = '11111111-1111-1111-1111-111111111111';

        await repo.write('sid-a', user, '{"a":1}', 1_000);
        await repo.write('sid-b', user, '{"b":1}', 5_000);

        expect((await repo.findValid('sid-a', 500))?.data).toBe('{"a":1}');
        expect(await repo.findValid('sid-a', 1_000)).toBeNull();

        await repo.extend('sid-a', 9_000);
        expect((await repo.findValid('sid-a', 1_000))?.expires_at).toBe(9_000);

        expect(await repo.removeExpired(6_000)).toBe(1);
        expect(await repo.removeByUser(user)).toBe(1);
        expect(await repo.findValid('sid-a', 0)).toBeNull();
    });

    it('DbSetupStateRepository: mark, list, remove', async() => {
        const repo = DbSetupStateRepository.getInstance();

        await repo.markApplied('seed-1');
        expect(await repo.isApplied('seed-1')).toBe(true);
        expect(await repo.getAllApplied()).toContain('seed-1');

        await repo.removeApplied('seed-1');
        expect(await repo.isApplied('seed-1')).toBe(false);
    });

    it('DBRepository with a value transformer: save, findOne, count, remove', async() => {
        const repo = TestItemRepository.getInstance();
        const saved = await repo.save(await repo.createEntity({name: 'a\'b"c\\d', active: true}));

        const found = await repo.findOne(saved.id);
        expect(found?.name).toBe('a\'b"c\\d');
        expect(found?.active).toBe(true);
        expect(await repo.countAll()).toBe(1);

        await repo.remove(saved.id);
        expect(await repo.findOne(saved.id)).toBeNull();
    });

    it('rejects an undefined where value instead of matching any row', async() => {
        const repo = TestItemRepository.getInstance();
        await repo.save(await repo.createEntity({name: 'x', active: false}));

        await expect(repo.findOne(undefined as unknown as number)).rejects.toThrow();
    });

    it('keeps a named second source apart from the default one', async() => {
        await DBHelper.init({...mariaDbTestOptions(), entities: [TestItem]}, true, 'second');

        const second = await DBHelper.getDataSource('second');
        const first = await DBHelper.getDataSource();

        expect(second).not.toBe(first);
        expect(second.isInitialized).toBe(true);
    });

    it('the service connects with an explicit utf8mb4 charset (4-byte characters survive), overridable', async() => {
        const text = 'whale 🐋 𠀋';
        const service = new OptionsMariaDBService(DBLoader, 'mariadb-charset', [], {migrationsRun: false, synchronize: false});

        expect(service.options()).toMatchObject({charset: MariaDBService.DEFAULT_CHARSET});

        await DBHelper.init(service.options(), false, 'charset-service');
        const source = await DBHelper.getDataSource('charset-service');
        const [vars] = await source.query('SELECT @@character_set_connection AS cs, @@collation_connection AS co');

        expect(vars).toEqual({cs: 'utf8mb4', co: 'utf8mb4_unicode_ci'});

        await source.query('CREATE TABLE `ft_test_utf8` (`id` int NOT NULL AUTO_INCREMENT, `text` varchar(64) NOT NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
        await source.query('INSERT INTO `ft_test_utf8` (`text`) VALUES (?)', [text]);
        const rows = await source.query('SELECT `text` FROM `ft_test_utf8`');

        expect(rows.map((r: {text: string;}) => r.text)).toEqual([text]);
        expect(new OptionsMariaDBService(DBLoader, 'm2', [], {charset: 'utf8mb4_bin'}).options()).toMatchObject({charset: 'utf8mb4_bin'});
    });

});