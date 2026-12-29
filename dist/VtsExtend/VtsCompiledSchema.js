export class VtsCompiledSchema {
    _schema;
    _check;
    _opaque;
    _arrayMode;
    constructor(schema, check, opaque, arrayMode) {
        this._schema = schema;
        this._check = check;
        this._opaque = opaque;
        this._arrayMode = arrayMode;
    }
    getArrayMode() {
        return this._arrayMode;
    }
    getSchema() {
        return this._schema;
    }
    check(data, options) {
        if (this._opaque) {
            return this._schema.validate(data, [], options);
        }
        return this._check(data, options) || this._schema.validate(data, [], options);
    }
    validate(data, errors, options) {
        if (!this._opaque && this._check(data, options)) {
            return true;
        }
        return this._schema.validate(data, errors, options);
    }
}
//# sourceMappingURL=VtsCompiledSchema.js.map