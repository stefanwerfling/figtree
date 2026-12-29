import {
    ArraySchema,
    BooleanSchema,
    DateSchema,
    DiscriminatorSchema,
    EnumSchema,
    EqualSchema,
    ErrorSchema,
    InstanceofSchema,
    NullSchema,
    NumberSchema,
    Object2Schema,
    ObjectSchema,
    ObjectSchemaOptions,
    OptionalSchema,
    OrSchema,
    RegExpSchema,
    Schema,
    SchemaErrors,
    SchemaOptions,
    StringSchemaOptions,
    StringSchema,
    UndefinedSchema,
    UnknownSchema,
    Vts
} from 'vts';
import {VtsArrayMode, VtsCheck, VtsCompiledSchema} from './VtsCompiledSchema.js';

/**
 * Compile options
 */
export type VtsCompileOptions = {

    /**
     * How arrays are walked (default 'exact'):
     * - 'exact': all own enumerable keys, like Object.entries() in vts — same result as vts in every case.
     * - 'index': indices 0..length-1 only (about 2x faster on large arrays). Own non-index properties of an
     *   array (arr.extra = 1) are not checked; JSON.parse / query parsers never create them and
     *   JSON.stringify does not send them. Holes are checked as undefined; where that fails, vts decides.
     */
    arrays?: VtsArrayMode;
};

/**
 * Compiled node
 */
type VtsNode = {

    /**
     * Fast boolean check, no error collection
     */
    check: VtsCheck;

    /**
     * The node delegates to a schema the compiler does not know (custom subclass), directly or through
     * optional()/discriminator(). Such a schema may write into the errors of its caller, so the root must
     * use the original validate().
     */
    opaque: boolean;
};

/**
 * Internal fields of the vts schema classes (vts declares them private/protected).
 */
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

/**
 * Compiles vts schemas into closures for the hot path (route validation).
 *
 * Why it is safe: the compiled check is only a shortcut for valid data. It returns true only where the
 * original validate() returns true; everything else (invalid data, unknown schema classes) runs through
 * the original vts validate(), so results and error lists are identical to vts.
 *
 * What it assumes: the schema structure does not change after compiling. The compiler enforces that —
 * it freezes every schema object it compiled and the item map / type list it took the structure from,
 * so a later change throws a TypeError (strict mode) instead of silently validating against an old
 * structure. Not frozen and read on every call: schema options (strict, ignoreAdditionalItems, test,
 * description) and enum objects. Schemas made with extend() are new objects and compile separately.
 *
 * Choose per schema where it is defined, e.g. in a schema file:
 *   export const SchemaList = VtsSchemaCompiler.prepare(Vts.object({...}), {arrays: 'index'});
 * DefaultRoute then uses that compiled schema; schemas not prepared are compiled on first use with 'exact'.
 */
export class VtsSchemaCompiler {

    /**
     * Compiled schemas
     * @protected
     */
    protected static _cache: WeakMap<Schema<unknown>, VtsCompiledSchema<unknown>> = new WeakMap();

    /**
     * Compiled nodes (shared sub schemas compile once)
     * @protected
     */
    protected static _nodes: Record<VtsArrayMode, WeakMap<object, VtsNode>> = {
        exact: new WeakMap(),
        index: new WeakMap()
    };

    /**
     * Array mode of the running compile (compile is synchronous)
     * @protected
     */
    protected static _mode: VtsArrayMode = 'exact';

    /**
     * Use compiled schemas in validate()
     * @protected
     */
    protected static _enabled: boolean = true;

    /**
     * Enable or disable the compiled path of validate() (e.g. for a product that changes schemas at runtime).
     * Disabled, validate() calls the schema's own validate() and compiles nothing.
     * @param {boolean} enabled
     */
    public static setEnabled(enabled: boolean): void {
        VtsSchemaCompiler._enabled = enabled;
    }

    /**
     * Is the compiled path enabled
     * @return {boolean}
     */
    public static isEnabled(): boolean {
        return VtsSchemaCompiler._enabled;
    }

    /**
     * Compile a schema (cached per schema object). Freezes the schema structure.
     * Without options an already compiled schema is returned as it is; new ones compile with 'exact'.
     * @param {Schema<T>} schema
     * @param {VtsCompileOptions} options
     * @template T
     * @return {VtsCompiledSchema<T>}
     * @throws {Error} the schema was already compiled with another array mode
     */
    public static compile<T>(schema: Schema<T>, options?: VtsCompileOptions): VtsCompiledSchema<T> {
        const cached = VtsSchemaCompiler._cache.get(schema);

        if (cached) {
            if (options?.arrays !== undefined && options.arrays !== cached.getArrayMode()) {
                throw new Error(
                    `VtsSchemaCompiler: schema already compiled with arrays: '${cached.getArrayMode()}', ` +
                    `requested '${options.arrays}' — prepare() it where it is defined, before first use`
                );
            }

            return cached as VtsCompiledSchema<T>;
        }

        const mode = options?.arrays ?? 'exact';
        const previous = VtsSchemaCompiler._mode;
        let node: VtsNode;

        VtsSchemaCompiler._mode = mode;

        try {
            node = VtsSchemaCompiler._compileNode(schema);
        } finally {
            VtsSchemaCompiler._mode = previous;
        }

        const compiled = new VtsCompiledSchema<T>(schema, node.check, node.opaque, mode);

        VtsSchemaCompiler._cache.set(schema, compiled);

        return compiled;
    }

    /**
     * Compile a schema and return it unchanged — for schema definitions:
     * export const SchemaX = VtsSchemaCompiler.prepare(Vts.object({...}), {arrays: 'index'});
     * @param {S} schema
     * @param {VtsCompileOptions} options
     * @template S
     * @return {S}
     */
    public static prepare<S extends Schema<unknown>>(schema: S, options?: VtsCompileOptions): S {
        VtsSchemaCompiler.compile(schema, options);
        return schema;
    }

    /**
     * Validate like schema.validate() (same result, same errors), compiled when enabled
     * @param {Schema<T>} schema
     * @param {unknown} data
     * @param {SchemaErrors} errors
     * @param {ObjectSchemaOptions} options
     * @template T
     * @return {boolean}
     */
    public static validate<T>(schema: Schema<T>, data: unknown, errors: SchemaErrors, options?: ObjectSchemaOptions): data is T {
        if (!VtsSchemaCompiler._enabled) {
            return schema.validate(data, errors, options);
        }

        return VtsSchemaCompiler.compile(schema).validate(data, errors, options);
    }

    /**
     * Fallback node: the original validate()
     * @param {Schema<unknown>} schema
     * @protected
     * @return {VtsNode}
     */
    protected static _opaqueNode(schema: Schema<unknown>): VtsNode {
        return {
            check: (data, options): boolean => schema.validate(data, [], options),
            opaque: true
        };
    }

    /**
     * Is value a vts schema
     * @param {unknown} value
     * @protected
     * @return {boolean}
     */
    protected static _isSchema(value: unknown): value is Schema<unknown> {
        return value instanceof Schema;
    }

    /**
     * Compile a node (cached)
     * @param {Schema<unknown>} schema
     * @protected
     * @return {VtsNode}
     */
    protected static _compileNode(schema: Schema<unknown>): VtsNode {
        const nodes = VtsSchemaCompiler._nodes[VtsSchemaCompiler._mode];
        const cached = nodes.get(schema);

        if (cached) {
            return cached;
        }

        const node = VtsSchemaCompiler._buildNode(schema);

        nodes.set(schema, node);

        return node;
    }

    /**
     * Build a node. Only the exact vts classes are compiled; subclasses may override validate().
     * @param {Schema<unknown>} schema
     * @protected
     * @return {VtsNode}
     */
    protected static _buildNode(schema: Schema<unknown>): VtsNode {
        const proto: unknown = Object.getPrototypeOf(schema);
        const internals = schema as unknown as VtsInternals;

        switch (proto) {
            case StringSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, VtsSchemaCompiler._stringNode(internals));

            case NumberSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => Vts.isNumber(d), opaque: false});

            case BooleanSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => typeof d === 'boolean', opaque: false});

            case NullSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => d === null, opaque: false});

            case UndefinedSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => typeof d === 'undefined', opaque: false});

            case UnknownSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (): boolean => true, opaque: false});

            case DateSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => Vts.isDate(d), opaque: false});

            case ErrorSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => Vts.isError(d), opaque: false});

            case RegExpSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, {check: (d): boolean => Vts.isRegExp(d), opaque: false});

            case EqualSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, VtsSchemaCompiler._equalNode(internals));

            case InstanceofSchema.prototype:
                return VtsSchemaCompiler._instanceofNode(schema, internals);

            case EnumSchema.prototype:
                return VtsSchemaCompiler._enumNode(schema, internals);

            case OptionalSchema.prototype:
            case DiscriminatorSchema.prototype:
                return VtsSchemaCompiler._wrapperNode(schema, internals, proto === OptionalSchema.prototype);

            case ArraySchema.prototype:
                return VtsSchemaCompiler._arrayNode(schema, internals);

            case OrSchema.prototype:
                return VtsSchemaCompiler._orNode(schema, internals);

            case ObjectSchema.prototype:
                return VtsSchemaCompiler._objectNode(schema, internals);

            case Object2Schema.prototype:
                return VtsSchemaCompiler._object2Node(schema, internals);

            default:
                return VtsSchemaCompiler._opaqueNode(schema);
        }
    }

    /**
     * Freeze the schema object (its fields hold the compiled structure) and return the node
     * @param {Schema<unknown>} schema
     * @param {VtsNode} node
     * @protected
     * @return {VtsNode}
     */
    protected static _frozen(schema: Schema<unknown>, node: VtsNode): VtsNode {
        Object.freeze(schema);
        return node;
    }

    /**
     * StringSchema: the options (test) are read on every call, as vts does
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _stringNode(internals: VtsInternals): VtsNode {
        return {
            check: (d): boolean => {
                if (typeof d !== 'string') {
                    return false;
                }

                // called as a method of the options, like StringSchema does
                return !internals._options?.test || internals._options.test(d);
            },
            opaque: false
        };
    }

    /**
     * EqualSchema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _equalNode(internals: VtsInternals): VtsNode {
        const value = internals._value;

        return {
            check: (d): boolean => d === value,
            opaque: false
        };
    }

    /**
     * InstanceofSchema
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _instanceofNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const ctor = internals._constructor;

        if (typeof ctor !== 'function') {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        return VtsSchemaCompiler._frozen(schema, {
            check: (d): boolean => d instanceof ctor,
            opaque: false
        });
    }

    /**
     * EnumSchema: the enum object belongs to the caller and is read on every call (own enumerable
     * values, like Object.entries() in vts) — it is neither copied nor frozen.
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _enumNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const enumObj = internals._enum;

        if (typeof enumObj !== 'object' || enumObj === null) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const values = enumObj as Record<string, unknown>;

        return VtsSchemaCompiler._frozen(schema, {
            check: (d): boolean => {
                for (const key in values) {
                    if (values[key] === d && Object.hasOwn(values, key)) {
                        return true;
                    }
                }

                return false;
            },
            opaque: false
        });
    }

    /**
     * OptionalSchema / DiscriminatorSchema
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @param {boolean} optional
     * @protected
     * @return {VtsNode}
     */
    protected static _wrapperNode(schema: Schema<unknown>, internals: VtsInternals, optional: boolean): VtsNode {
        const inner = internals._schema;

        if (!VtsSchemaCompiler._isSchema(inner)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const innerNode = VtsSchemaCompiler._compileNode(inner);
        const innerCheck = innerNode.check;

        return VtsSchemaCompiler._frozen(schema, {
            check: optional ?
                (d, o): boolean => typeof d === 'undefined' || innerCheck(d, o) :
                innerCheck,
            // both pass the caller's errors through
            opaque: innerNode.opaque
        });
    }

    /**
     * ArraySchema: own enumerable keys like Object.entries() in vts (for...in also visits inherited
     * enumerable keys — only stricter, then vts decides)
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _arrayNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const elements = internals._elementsSchema;

        if (!VtsSchemaCompiler._isSchema(elements)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const elementCheck = VtsSchemaCompiler._compileNode(elements).check;

        if (VtsSchemaCompiler._mode === 'index') {
            return VtsSchemaCompiler._frozen(schema, {
                check: (d, o): boolean => {
                    if (!Array.isArray(d)) {
                        return false;
                    }

                    for (const element of d) {
                        if (!elementCheck(element, o)) {
                            return false;
                        }
                    }

                    return true;
                },
                opaque: false
            });
        }

        return VtsSchemaCompiler._frozen(schema, {
            check: (d, o): boolean => {
                if (!Array.isArray(d)) {
                    return false;
                }

                for (const key in d) {
                    if (!elementCheck(d[key as unknown as number], o)) {
                        return false;
                    }
                }

                return true;
            },
            opaque: false
        });
    }

    /**
     * OrSchema
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _orNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const types = internals._types;

        if (!Array.isArray(types)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const checks: VtsCheck[] = [];

        for (let i = 0; i < types.length; i++) {
            const type: unknown = types[i];

            // a hole or a non schema throws in vts — leave that to vts
            if (!(i in types) || !VtsSchemaCompiler._isSchema(type)) {
                return VtsSchemaCompiler._opaqueNode(schema);
            }

            checks.push(VtsSchemaCompiler._compileNode(type).check);
        }

        Object.freeze(types);

        return VtsSchemaCompiler._frozen(schema, {
            check: (d, o): boolean => {
                for (const check of checks) {
                    if (check(d, o)) {
                        return true;
                    }
                }

                return false;
            },
            opaque: false
        });
    }

    /**
     * ObjectSchema: keys and their checks are compiled, the object options are read on every call
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _objectNode(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const items = internals._schemaItems;

        if (typeof items !== 'object' || items === null) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const keys = Object.keys(items);
        const checks: VtsCheck[] = [];
        const required: boolean[] = [];

        for (const key of keys) {
            const item = items[key];

            // vts throws on a non schema item — leave that to vts
            if (!VtsSchemaCompiler._isSchema(item)) {
                return VtsSchemaCompiler._opaqueNode(schema);
            }

            checks.push(VtsSchemaCompiler._compileNode(item).check);
            required.push(!(item instanceof OptionalSchema));
        }

        Object.freeze(items);

        const count = keys.length;

        return VtsSchemaCompiler._frozen(schema, {
            check: (d, o): boolean => {
                const own = internals._options?.objectSchema;
                const strict = o?.objectSchema?.strict ?? own?.strict ?? true;

                if (!Vts.isObject(d, strict)) {
                    return false;
                }

                for (let i = 0; i < count; i++) {
                    const key = keys[i];

                    if (key in d) {
                        if (!checks[i](d[key], o)) {
                            return false;
                        }
                    } else if (required[i]) {
                        // also a missing discriminator
                        return false;
                    }
                }

                if (!(o?.objectSchema?.ignoreAdditionalItems ?? own?.ignoreAdditionalItems ?? false)) {
                    for (const dataKey in d) {
                        if (!(dataKey in items)) {
                            return false;
                        }
                    }
                }

                return true;
            },
            opaque: false
        });
    }

    /**
     * Object2Schema: vts validates its keys and values without the caller's options
     * @param {Schema<unknown>} schema
     * @param {VtsInternals} internals
     * @protected
     * @return {VtsNode}
     */
    protected static _object2Node(schema: Schema<unknown>, internals: VtsInternals): VtsNode {
        const keySchema = internals._keySchema;
        const valuesSchema = internals._valuesSchema;

        if (!VtsSchemaCompiler._isSchema(keySchema) || !VtsSchemaCompiler._isSchema(valuesSchema)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }

        const keyCheck = VtsSchemaCompiler._compileNode(keySchema).check;
        const valueCheck = VtsSchemaCompiler._compileNode(valuesSchema).check;

        return VtsSchemaCompiler._frozen(schema, {
            check: (d): boolean => {
                if (!Vts.isObject(d)) {
                    return false;
                }

                for (const key in d) {
                    if (!keyCheck(key, undefined) || !valueCheck(d[key], undefined)) {
                        return false;
                    }
                }

                return true;
            },
            opaque: false
        });
    }

}