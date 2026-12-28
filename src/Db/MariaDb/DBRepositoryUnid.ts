import {DeepPartial, DeleteResult, EntityTarget, Repository} from 'typeorm';
import {DBBaseEntityUnid} from './DBBaseEntityUnid.js';
import {DBHelper} from './DBHelper.js';

/**
 * DB Repository for unid`s with type string
 * @template T
 */
export abstract class DBRepositoryUnid<T extends DBBaseEntityUnid> {

    /**
     * instance
     * @protected
     */
    protected static _instance: Map<string, DBRepositoryUnid<any>> = new Map();

    /**
     * entity target of this repository
     * @protected
     */
    protected readonly _target: EntityTarget<T>;

    /**
     * Repository for T, resolved against the DataSource that is current at the
     * time of the access. It is deliberately not cached: after DBHelper.init()
     * or closeAllSources() (service restart, health-check recovery) a cached
     * repository would keep using the old, possibly destroyed DataSource, and a
     * repository created before DBHelper.init() would stay rejected forever.
     * @protected
     */
    protected get _repository(): Promise<Repository<T>> {
        return DBHelper.getRepository(this._target);
    }

    /**
     * Get Single Instance
     * @template S extends DBRepositoryUnid
     * @template TEntityUnid extends DBBaseEntityUnid
     * @return {S}
     */
    protected static getSingleInstance<S extends DBRepositoryUnid<any>, TEntityUnid extends DBBaseEntityUnid>(
        this: { new(target: EntityTarget<TEntityUnid>): S; REGISTER_NAME: string; },
        target: EntityTarget<TEntityUnid>
    ): S {
        if (!DBRepositoryUnid._instance.has(this.REGISTER_NAME)) {
            DBRepositoryUnid._instance.set(this.REGISTER_NAME, new this(target));
        }

        return DBRepositoryUnid._instance.get(this.REGISTER_NAME) as S;
    }

    /**
     * constructor
     * @param {DBBaseEntityUnid} target
     */
    protected constructor(target: EntityTarget<T>) {
        this._target = target;
    }

    /**
     * count all entries
     * @return number
     */
    public async countAll(): Promise<number> {
        const repository = await this._repository;
        return repository.count();
    }

    /**
     * find all entries
     * @return {T[]}
     */
    public async findAll(): Promise<T[]> {
        const repository = await this._repository;
        return repository.find();
    }

    /**
     * find one entry by id
     * @param {string} unid
     * @return {T|null}
     */
    public async findOne(unid: string): Promise<T | null> {
        const repository = await this._repository as Repository<DBBaseEntityUnid>;

        const result = await repository.findOne({
            where: {
                unid: unid
            }
        });

        if (result) {
            return result as T;
        }

        return null;
    }

    /**
     * Create an entity (only create an instance)
     * @param {DeepPartial<T>} entityLike
     * @return {T}
     */
    public async createEntity(entityLike: DeepPartial<T>): Promise<T> {
        const repository = await this._repository;
        return repository.create(entityLike);
    }

    /**
     * Remove a row (entry) by ID.
     * @param {string} unid - ID from entry.
     * @returns {DeleteResult}
     */
    public async remove(unid: string): Promise<DeleteResult> {
        const repository = await this._repository;
        return repository.delete(unid);
    }

    /**
     * Save an entry object extend from DBBaseEntityId.
     * @param {T} entity
     * @returns {T extend DBBaseEntityUnid}
     */
    public async save(entity: T): Promise<T> {
        const repository = await this._repository;
        return repository.save(entity);
    }

    /**
     * Get access to repository for cross-query building and more.
     * @returns {Repository<DBBaseEntityUnid>}
     */
    public async getRepository(): Promise<Repository<T>> {
        return this._repository;
    }

    /**
     * Return the table name.
     * @returns {string}
     */
    public async getTableName(): Promise<string> {
        const repository = await this._repository;
        return repository.metadata.name;
    }

}