/* eslint-disable max-classes-per-file */
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DataSource, DataSourceOptions, EntitySchema, Repository} from 'typeorm';
import {DBHelper} from '../../../src/Db/MariaDb/DBHelper.js';
import {DBRepository} from '../../../src/Db/MariaDb/DBRepository.js';
import {DBRepositoryBase} from '../../../src/Db/MariaDb/DBRepositoryBase.js';
import {DBRepositoryUnid} from '../../../src/Db/MariaDb/DBRepositoryUnid.js';

const Item = new EntitySchema<any>({name: 'lifecycle_item', columns: {id: {type: Number, primary: true}}});

/**
 * Concrete subclasses of the three repository bases
 */
class BaseRepo extends DBRepositoryBase<any> {

    public static REGISTER_NAME = 'lifecycle_base';

    public static getInstance(): BaseRepo {
        return super.getSingleInstance(Item);
    }

}

class IdRepo extends DBRepository<any> {

    public static REGISTER_NAME = 'lifecycle_id';

    public static getInstance(): IdRepo {
        return super.getSingleInstance(Item);
    }

}

class UnidRepo extends DBRepositoryUnid<any> {

    public static REGISTER_NAME = 'lifecycle_unid';

    public static getInstance(): UnidRepo {
        return super.getSingleInstance(Item);
    }

}

/**
 * Access to the static maps of DBHelper / the repository bases
 */
const internals = DBHelper as unknown as {_sources: Map<string, DataSource>; _options: Map<string, DataSourceOptions>;};

const clearSingletons = (): void => {
    (DBRepositoryBase as any)._instance.clear();
    (DBRepository as any)._instance.clear();
    (DBRepositoryUnid as any)._instance.clear();
};

const fakeSource = (label: string): DataSource => {
    const repo = {label: label} as unknown as Repository<any>;

    return {
        isInitialized: true,
        initialize: vi.fn(),
        destroy: vi.fn().mockResolvedValue(undefined),
        getRepository: vi.fn().mockReturnValue(repo)
    } as unknown as DataSource;
};

const repos = [
    ['DBRepositoryBase', (): BaseRepo => BaseRepo.getInstance()],
    ['DBRepository', (): IdRepo => IdRepo.getInstance()],
    ['DBRepositoryUnid', (): UnidRepo => UnidRepo.getInstance()]
] as const;

describe('repository singletons follow the current DataSource', () => {

    afterEach(() => {
        vi.restoreAllMocks();
        internals._sources.clear();
        internals._options.clear();
        clearSingletons();
    });

    it.each(repos)('%s: creating the singleton before DBHelper.init() does not reject', async(_name, getInstance) => {
        const onUnhandled = vi.fn();
        process.on('unhandledRejection', onUnhandled);

        try {
            getInstance();
            await new Promise((resolve) => {
                setTimeout(resolve, 10);
            });

            expect(onUnhandled).not.toHaveBeenCalled();

            internals._sources.set('default', fakeSource('first'));
            const repo = await getInstance().getRepository();

            expect((repo as any).label).toBe('first');
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
    });

    it.each(repos)('%s: uses the new DataSource after the source was replaced', async(_name, getInstance) => {
        internals._sources.set('default', fakeSource('first'));
        const instance = getInstance();

        expect(((await instance.getRepository()) as any).label).toBe('first');

        // service restart: closeAllSources() + init() / health-check recovery: init() again
        internals._sources.set('default', fakeSource('second'));

        expect(getInstance()).toBe(instance);
        expect(((await instance.getRepository()) as any).label).toBe('second');
    });

});

describe('DBHelper.init', () => {

    afterEach(() => {
        vi.restoreAllMocks();
        internals._sources.clear();
        internals._options.clear();
    });

    it('closes the DataSource it replaces', async() => {
        vi.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function initializeStub(this: DataSource) {
            return this;
        });

        const previous = fakeSource('previous');
        internals._sources.set('default', previous);

        await DBHelper.init({type: 'mysql'});

        expect(previous.destroy).toHaveBeenCalledOnce();
        expect(internals._sources.get('default')).not.toBe(previous);
    });

    it('keeps the old DataSource when the new one fails to initialize', async() => {
        vi.spyOn(DataSource.prototype, 'initialize').mockRejectedValue(new Error('ECONNREFUSED'));

        const previous = fakeSource('previous');
        internals._sources.set('default', previous);

        await expect(DBHelper.init({type: 'mysql'})).rejects.toThrow('ECONNREFUSED');

        expect(previous.destroy).not.toHaveBeenCalled();
        expect(internals._sources.get('default')).toBe(previous);
    });

});