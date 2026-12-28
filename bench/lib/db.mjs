/**
 * MariaDB setup for the benchmark (B8 + DbSessionStore). Uses the FigTree
 * `DBHelper` data source; the bench table is a plain TypeORM `EntitySchema`
 * (no decorators needed in .mjs).
 */
import {EntitySchema} from 'typeorm';
import {loadFigtree} from './figtree.mjs';

const {DBHelper, HttpSession} = await loadFigtree();

export const BenchItem = new EntitySchema({
    name: 'bench_item',
    tableName: 'bench_item',
    columns: {
        id: {type: 'int', primary: true, generated: true},
        name: {type: 'varchar', length: 64},
        value: {type: 'int'}
    }
});

export class BenchItemRepository {

    static _instance = null;

    static getInstance() {
        if (BenchItemRepository._instance === null) {
            BenchItemRepository._instance = new BenchItemRepository();
        }

        return BenchItemRepository._instance;
    }

    async findPage(limit) {
        const repo = await DBHelper.getRepository(BenchItem);
        return repo.find({order: {id: 'ASC'}, take: limit});
    }

}

/**
 * @param {{host: string, port: number, user: string, password: string, database: string, poolSize?: number}} db
 */
export const setupDb = async(db) => {
    await DBHelper.init({
        type: 'mysql',
        host: db.host,
        port: db.port,
        username: db.user,
        password: db.password,
        database: db.database,
        entities: [BenchItem, HttpSession],
        synchronize: true,
        logging: false,
        poolSize: db.poolSize ?? 10
    }, false);

    const repo = await DBHelper.getRepository(BenchItem);

    if (await repo.count() === 0) {
        await repo.insert(Array.from({length: 200}, (_, i) => ({name: `row ${i}`, value: i * 7})));
    }
};
