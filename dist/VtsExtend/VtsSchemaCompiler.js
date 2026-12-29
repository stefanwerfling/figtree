import { SchemaCompiler } from 'vts';
export class VtsSchemaCompiler {
    static _enabled = true;
    static setEnabled(enabled) {
        VtsSchemaCompiler._enabled = enabled;
    }
    static isEnabled() {
        return VtsSchemaCompiler._enabled;
    }
    static compile(schema, options) {
        return SchemaCompiler.compile(schema, options);
    }
    static prepare(schema, options) {
        return SchemaCompiler.prepare(schema, options);
    }
    static validate(schema, data, errors, options) {
        if (!VtsSchemaCompiler._enabled) {
            return schema.validate(data, errors, options);
        }
        return SchemaCompiler.validate(schema, data, errors, options);
    }
}
//# sourceMappingURL=VtsSchemaCompiler.js.map