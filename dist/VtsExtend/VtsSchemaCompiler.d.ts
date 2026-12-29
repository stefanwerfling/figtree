import { CompiledSchema, ObjectSchemaOptions, Schema, SchemaCompilerOptions, SchemaErrors } from 'vts';
export type VtsCompileOptions = SchemaCompilerOptions;
export declare class VtsSchemaCompiler {
    protected static _enabled: boolean;
    static setEnabled(enabled: boolean): void;
    static isEnabled(): boolean;
    static compile<T>(schema: Schema<T>, options?: VtsCompileOptions): CompiledSchema<T>;
    static prepare<S extends Schema<unknown>>(schema: S, options?: VtsCompileOptions): S;
    static validate<T>(schema: Schema<T>, data: unknown, errors: SchemaErrors, options?: ObjectSchemaOptions): data is T;
}
