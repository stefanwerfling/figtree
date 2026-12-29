import { ObjectSchemaOptions, Schema, SchemaErrors } from 'vts';
export type VtsArrayMode = 'exact' | 'index';
export type VtsCheck = (data: unknown, options: ObjectSchemaOptions | undefined) => boolean;
export declare class VtsCompiledSchema<T> {
    protected readonly _schema: Schema<T>;
    protected readonly _check: VtsCheck;
    protected readonly _opaque: boolean;
    protected readonly _arrayMode: VtsArrayMode;
    constructor(schema: Schema<T>, check: VtsCheck, opaque: boolean, arrayMode: VtsArrayMode);
    getArrayMode(): VtsArrayMode;
    getSchema(): Schema<T>;
    check(data: unknown, options?: ObjectSchemaOptions): data is T;
    validate(data: unknown, errors: SchemaErrors, options?: ObjectSchemaOptions): data is T;
}
