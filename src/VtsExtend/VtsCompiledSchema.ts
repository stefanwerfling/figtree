import {ObjectSchemaOptions, Schema, SchemaErrors} from 'vts';

/**
 * How the compiled check walks arrays, see VtsCompileOptions
 */
export type VtsArrayMode = 'exact' | 'index';

/**
 * Compiled check: true only if the original vts validate() would return true.
 */
export type VtsCheck = (data: unknown, options: ObjectSchemaOptions | undefined) => boolean;

/**
 * A schema compiled by VtsSchemaCompiler
 * @template T
 */
export class VtsCompiledSchema<T> {

    /**
     * Source schema
     * @protected
     */
    protected readonly _schema: Schema<T>;

    /**
     * Compiled check
     * @protected
     */
    protected readonly _check: VtsCheck;

    /**
     * Root must use the original validate()
     * @protected
     */
    protected readonly _opaque: boolean;

    /**
     * Array mode
     * @protected
     */
    protected readonly _arrayMode: VtsArrayMode;

    /**
     * Constructor
     * @param {Schema<T>} schema
     * @param {VtsCheck} check
     * @param {boolean} opaque
     * @param {VtsArrayMode} arrayMode
     */
    public constructor(schema: Schema<T>, check: VtsCheck, opaque: boolean, arrayMode: VtsArrayMode) {
        this._schema = schema;
        this._check = check;
        this._opaque = opaque;
        this._arrayMode = arrayMode;
    }

    /**
     * Return the array mode it was compiled with
     * @return {VtsArrayMode}
     */
    public getArrayMode(): VtsArrayMode {
        return this._arrayMode;
    }

    /**
     * Return the source schema
     * @return {Schema<T>}
     */
    public getSchema(): Schema<T> {
        return this._schema;
    }

    /**
     * Fast check without error collection; same result as the schema's validate()
     * @param {unknown} data
     * @param {ObjectSchemaOptions} options
     * @return {boolean}
     */
    public check(data: unknown, options?: ObjectSchemaOptions): data is T {
        if (this._opaque) {
            return this._schema.validate(data, [], options);
        }

        return this._check(data, options) || this._schema.validate(data, [], options);
    }

    /**
     * Validate like the schema's validate(): same result, same errors.
     * Valid data takes the compiled path; invalid data is validated again by vts to collect the errors.
     * @param {unknown} data
     * @param {SchemaErrors} errors
     * @param {ObjectSchemaOptions} options
     * @return {boolean}
     */
    public validate(data: unknown, errors: SchemaErrors, options?: ObjectSchemaOptions): data is T {
        if (!this._opaque && this._check(data, options)) {
            return true;
        }

        return this._schema.validate(data, errors, options);
    }

}