import { ObjectSchemaOptions, Schema, SchemaErrors, SchemaOptions, StringSchemaOptions } from 'vts';
import { VtsArrayMode, VtsCheck, VtsCompiledSchema } from './VtsCompiledSchema.js';
export type VtsCompileOptions = {
    arrays?: VtsArrayMode;
};
type VtsNode = {
    check: VtsCheck;
    opaque: boolean;
};
type VtsInternals = {
    _options?: SchemaOptions & ObjectSchemaOptions & StringSchemaOptions;
    _schemaItems?: Record<string, unknown>;
    _elementsSchema?: unknown;
    _types?: unknown;
    _schema?: unknown;
    _enum?: unknown;
    _value?: unknown;
    _constructor?: unknown;
    _keySchema?: unknown;
    _valuesSchema?: unknown;
};
export declare class VtsSchemaCompiler {
    protected static _cache: WeakMap<Schema<unknown>, VtsCompiledSchema<unknown>>;
    protected static _nodes: Record<VtsArrayMode, WeakMap<object, VtsNode>>;
    protected static _mode: VtsArrayMode;
    protected static _enabled: boolean;
    static setEnabled(enabled: boolean): void;
    static isEnabled(): boolean;
    static compile<T>(schema: Schema<T>, options?: VtsCompileOptions): VtsCompiledSchema<T>;
    static prepare<S extends Schema<unknown>>(schema: S, options?: VtsCompileOptions): S;
    static validate<T>(schema: Schema<T>, data: unknown, errors: SchemaErrors, options?: ObjectSchemaOptions): data is T;
    protected static _opaqueNode(schema: Schema<unknown>): VtsNode;
    protected static _isSchema(value: unknown): value is Schema<unknown>;
    protected static _compileNode(schema: Schema<unknown>): VtsNode;
    protected static _buildNode(schema: Schema<unknown>): VtsNode;
    protected static _frozen(schema: Schema<unknown>, node: VtsNode): VtsNode;
    protected static _stringNode(internals: VtsInternals): VtsNode;
    protected static _equalNode(internals: VtsInternals): VtsNode;
    protected static _instanceofNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
    protected static _enumNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
    protected static _wrapperNode(schema: Schema<unknown>, internals: VtsInternals, optional: boolean): VtsNode;
    protected static _arrayNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
    protected static _orNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
    protected static _objectNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
    protected static _object2Node(schema: Schema<unknown>, internals: VtsInternals): VtsNode;
}
export {};
