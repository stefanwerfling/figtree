import { DataSource } from 'typeorm';
export class DBHelper {
    static _sources = new Map();
    static _options = new Map();
    static _useHistory = true;
    static async init(options, useHistory = true) {
        this._useHistory = useHistory;
        let name = 'default';
        if (options.name) {
            name = options.name;
        }
        DBHelper._options.set(name, options);
        const previous = DBHelper._sources.get(name);
        const dataSource = new DataSource(options);
        await dataSource.initialize();
        DBHelper._sources.set(name, dataSource);
        if (previous && previous !== dataSource && previous.isInitialized) {
            await previous.destroy().catch((err) => {
                console.warn(`⚠️ Closing the replaced DataSource '${name}' failed`, err);
            });
        }
    }
    static async ensureInitialized(name, retries = 5, delayMs = 3000) {
        let dataSource = DBHelper._sources.get(name);
        if (!dataSource) {
            const options = DBHelper._options.get(name);
            if (!options) {
                throw new Error(`No DataSourceOptions found for '${name}'`);
            }
            dataSource = new DataSource(options);
            DBHelper._sources.set(name, dataSource);
        }
        if (!dataSource.isInitialized) {
            for (let i = 0; i < retries; i++) {
                try {
                    await dataSource.initialize();
                    console.log(`✅ DataSource '${name}' re-initialized`);
                    return dataSource;
                }
                catch (err) {
                    console.warn(`⚠️ Reconnect attempt ${i + 1}/${retries} failed for '${name}'`);
                    if (i === retries - 1) {
                        throw err;
                    }
                    await new Promise((resolve) => {
                        setTimeout(resolve, delayMs);
                    });
                }
            }
        }
        return dataSource;
    }
    static async getDataSource(sourceName) {
        const name = sourceName || 'default';
        return await DBHelper.ensureInitialized(name);
    }
    static async getRepository(target, sourceName) {
        const dataSource = await DBHelper.getDataSource(sourceName);
        return dataSource.getRepository(target);
    }
    static async runMigrations(sourceName, baseline) {
        const dataSource = await DBHelper.getDataSource(sourceName);
        if (baseline) {
            const legacy = await dataSource.query(`SHOW TABLES LIKE '${baseline.legacyTable}'`);
            if (legacy.length > 0) {
                const migrationsTable = await dataSource.query('SHOW TABLES LIKE \'migrations\'');
                if (migrationsTable.length === 0) {
                    await dataSource.query('CREATE TABLE `migrations` (`id` int NOT NULL AUTO_INCREMENT, `timestamp` bigint NOT NULL, `name` varchar(255) NOT NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB');
                }
                const stamped = await dataSource.query('SELECT 1 FROM `migrations` WHERE `name` = ? LIMIT 1', [baseline.migrationName]);
                if (stamped.length === 0) {
                    await dataSource.query('INSERT INTO `migrations`(`timestamp`, `name`) VALUES (?, ?)', [baseline.timestamp, baseline.migrationName]);
                }
            }
        }
        await dataSource.runMigrations();
    }
    static async closeAllSources() {
        for await (const [key, dataSource] of DBHelper._sources) {
            await dataSource.destroy();
            DBHelper._sources.delete(key);
        }
    }
}
//# sourceMappingURL=DBHelper.js.map