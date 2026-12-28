import { BaseEntity, DeepPartial, EntityTarget, Repository } from 'typeorm';
export declare abstract class DBRepositoryBase<T extends BaseEntity> {
    protected static _instance: Map<string, DBRepositoryBase<any>>;
    protected readonly _target: EntityTarget<T>;
    protected get _repository(): Promise<Repository<T>>;
    protected static getSingleInstance<S extends DBRepositoryBase<any>, TEntity extends BaseEntity>(this: {
        new (target: EntityTarget<TEntity>): S;
        REGISTER_NAME: string;
    }, target: EntityTarget<TEntity>): S;
    protected constructor(target: EntityTarget<T>);
    countAll(): Promise<number>;
    findAll(): Promise<T[]>;
    getRepository(): Promise<Repository<T>>;
    getTableName(): Promise<string>;
    createEntity(entityLike: DeepPartial<T>): Promise<T>;
    save(entity: T): Promise<T>;
}
