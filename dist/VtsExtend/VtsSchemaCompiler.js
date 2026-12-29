import { ArraySchema, BooleanSchema, DateSchema, DiscriminatorSchema, EnumSchema, EqualSchema, ErrorSchema, InstanceofSchema, NullSchema, NumberSchema, Object2Schema, ObjectSchema, OptionalSchema, OrSchema, RegExpSchema, Schema, StringSchema, UndefinedSchema, UnknownSchema, Vts } from 'vts';
import { VtsCompiledSchema } from './VtsCompiledSchema.js';
export class VtsSchemaCompiler {
    static _cache = new WeakMap();
    static _nodes = {
        exact: new WeakMap(),
        index: new WeakMap()
    };
    static _mode = 'exact';
    static _enabled = true;
    static setEnabled(enabled) {
        VtsSchemaCompiler._enabled = enabled;
    }
    static isEnabled() {
        return VtsSchemaCompiler._enabled;
    }
    static compile(schema, options) {
        const cached = VtsSchemaCompiler._cache.get(schema);
        if (cached) {
            if (options?.arrays !== undefined && options.arrays !== cached.getArrayMode()) {
                throw new Error(`VtsSchemaCompiler: schema already compiled with arrays: '${cached.getArrayMode()}', ` +
                    `requested '${options.arrays}' — prepare() it where it is defined, before first use`);
            }
            return cached;
        }
        const mode = options?.arrays ?? 'exact';
        const previous = VtsSchemaCompiler._mode;
        let node;
        VtsSchemaCompiler._mode = mode;
        try {
            node = VtsSchemaCompiler._compileNode(schema);
        }
        finally {
            VtsSchemaCompiler._mode = previous;
        }
        const compiled = new VtsCompiledSchema(schema, node.check, node.opaque, mode);
        VtsSchemaCompiler._cache.set(schema, compiled);
        return compiled;
    }
    static prepare(schema, options) {
        VtsSchemaCompiler.compile(schema, options);
        return schema;
    }
    static validate(schema, data, errors, options) {
        if (!VtsSchemaCompiler._enabled) {
            return schema.validate(data, errors, options);
        }
        return VtsSchemaCompiler.compile(schema).validate(data, errors, options);
    }
    static _opaqueNode(schema) {
        return {
            check: (data, options) => schema.validate(data, [], options),
            opaque: true
        };
    }
    static _isSchema(value) {
        return value instanceof Schema;
    }
    static _compileNode(schema) {
        const nodes = VtsSchemaCompiler._nodes[VtsSchemaCompiler._mode];
        const cached = nodes.get(schema);
        if (cached) {
            return cached;
        }
        const node = VtsSchemaCompiler._buildNode(schema);
        nodes.set(schema, node);
        return node;
    }
    static _buildNode(schema) {
        const proto = Object.getPrototypeOf(schema);
        const internals = schema;
        switch (proto) {
            case StringSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, VtsSchemaCompiler._stringNode(internals));
            case NumberSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => Vts.isNumber(d), opaque: false });
            case BooleanSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => typeof d === 'boolean', opaque: false });
            case NullSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => d === null, opaque: false });
            case UndefinedSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => typeof d === 'undefined', opaque: false });
            case UnknownSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: () => true, opaque: false });
            case DateSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => Vts.isDate(d), opaque: false });
            case ErrorSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => Vts.isError(d), opaque: false });
            case RegExpSchema.prototype:
                return VtsSchemaCompiler._frozen(schema, { check: (d) => Vts.isRegExp(d), opaque: false });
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
    static _frozen(schema, node) {
        Object.freeze(schema);
        return node;
    }
    static _stringNode(internals) {
        return {
            check: (d) => {
                if (typeof d !== 'string') {
                    return false;
                }
                const test = internals._options?.test;
                return !test || test(d);
            },
            opaque: false
        };
    }
    static _equalNode(internals) {
        const value = internals._value;
        return {
            check: (d) => d === value,
            opaque: false
        };
    }
    static _instanceofNode(schema, internals) {
        const ctor = internals._constructor;
        if (typeof ctor !== 'function') {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        return VtsSchemaCompiler._frozen(schema, {
            check: (d) => d instanceof ctor,
            opaque: false
        });
    }
    static _enumNode(schema, internals) {
        const enumObj = internals._enum;
        if (typeof enumObj !== 'object' || enumObj === null) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const values = enumObj;
        return VtsSchemaCompiler._frozen(schema, {
            check: (d) => {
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
    static _wrapperNode(schema, internals, optional) {
        const inner = internals._schema;
        if (!VtsSchemaCompiler._isSchema(inner)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const innerNode = VtsSchemaCompiler._compileNode(inner);
        const innerCheck = innerNode.check;
        return VtsSchemaCompiler._frozen(schema, {
            check: optional ?
                (d, o) => typeof d === 'undefined' || innerCheck(d, o) :
                innerCheck,
            opaque: innerNode.opaque
        });
    }
    static _arrayNode(schema, internals) {
        const elements = internals._elementsSchema;
        if (!VtsSchemaCompiler._isSchema(elements)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const elementCheck = VtsSchemaCompiler._compileNode(elements).check;
        if (VtsSchemaCompiler._mode === 'index') {
            return VtsSchemaCompiler._frozen(schema, {
                check: (d, o) => {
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
            check: (d, o) => {
                if (!Array.isArray(d)) {
                    return false;
                }
                for (const key in d) {
                    if (!elementCheck(d[key], o)) {
                        return false;
                    }
                }
                return true;
            },
            opaque: false
        });
    }
    static _orNode(schema, internals) {
        const types = internals._types;
        if (!Array.isArray(types)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const checks = [];
        for (let i = 0; i < types.length; i++) {
            const type = types[i];
            if (!(i in types) || !VtsSchemaCompiler._isSchema(type)) {
                return VtsSchemaCompiler._opaqueNode(schema);
            }
            checks.push(VtsSchemaCompiler._compileNode(type).check);
        }
        Object.freeze(types);
        return VtsSchemaCompiler._frozen(schema, {
            check: (d, o) => {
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
    static _objectNode(schema, internals) {
        const items = internals._schemaItems;
        if (typeof items !== 'object' || items === null) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const keys = Object.keys(items);
        const checks = [];
        const required = [];
        for (const key of keys) {
            const item = items[key];
            if (!VtsSchemaCompiler._isSchema(item)) {
                return VtsSchemaCompiler._opaqueNode(schema);
            }
            checks.push(VtsSchemaCompiler._compileNode(item).check);
            required.push(!(item instanceof OptionalSchema));
        }
        Object.freeze(items);
        const count = keys.length;
        return VtsSchemaCompiler._frozen(schema, {
            check: (d, o) => {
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
                    }
                    else if (required[i]) {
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
    static _object2Node(schema, internals) {
        const keySchema = internals._keySchema;
        const valuesSchema = internals._valuesSchema;
        if (!VtsSchemaCompiler._isSchema(keySchema) || !VtsSchemaCompiler._isSchema(valuesSchema)) {
            return VtsSchemaCompiler._opaqueNode(schema);
        }
        const keyCheck = VtsSchemaCompiler._compileNode(keySchema).check;
        const valueCheck = VtsSchemaCompiler._compileNode(valuesSchema).check;
        return VtsSchemaCompiler._frozen(schema, {
            check: (d) => {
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
//# sourceMappingURL=VtsSchemaCompiler.js.map