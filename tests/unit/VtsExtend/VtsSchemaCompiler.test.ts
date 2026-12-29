/* eslint-disable max-classes-per-file -- test fixtures */
import {describe, expect, it} from 'vitest';
import {ObjectSchemaOptions, Schema, SchemaCompiler, SchemaErrors, StringSchema, Vts} from 'vts';
import {VtsSchemaCompiler} from '../../../src/VtsExtend/VtsSchemaCompiler.js';

/**
 * Seeded PRNG (Park-Miller)
 */
const rng = (seed: number): () => number => {
    let a = seed % 2147483647 || 1;

    return (): number => {
        a = a * 48271 % 2147483647;
        return (a - 1) / 2147483646;
    };
};

const pick = <T>(r: () => number, arr: T[]): T => arr[Math.floor(r() * arr.length)];

enum Color {
    red = 'red',
    green = 'green'
}

enum Level {
    low = 0,
    high = 1
}

type Gen = {
    schema: Schema<unknown>;
    sample: () => unknown;
};

const KEYS = ['a', 'b', 'c', 'type', 'list', 'x', 'toString', 'constructor'];

/**
 * Random schema with a matching sample generator; the samples are mutated to get invalid data too
 */
const genSchema = (r: () => number, depth: number): Gen => {
    const choose = <T>(arr: T[]): T => arr[Math.floor(r() * arr.length)];
    const leaf = depth <= 0 || r() < 0.35;

    if (leaf) {
        return choose<() => Gen>([
            (): Gen => ({schema: Vts.string(), sample: () => 'abc'}),
            (): Gen => ({schema: Vts.string({test: (s) => s.length < 4}), sample: () => choose(['ab', 'abcdef'])}),
            (): Gen => ({schema: Vts.dateString(), sample: () => choose(['2026-01-01', 'nope'])}),
            (): Gen => ({schema: Vts.number(), sample: () => choose([1, 2.5, Number.NaN, Infinity])}),
            (): Gen => ({schema: Vts.boolean(), sample: () => r() < 0.5}),
            (): Gen => ({schema: Vts.null(), sample: () => null}),
            (): Gen => ({schema: Vts.undefined(), sample: () => undefined}),
            (): Gen => ({schema: Vts.unknown(), sample: () => choose([1, 'x', null, {}])}),
            (): Gen => ({schema: Vts.date(), sample: () => choose([new Date(), new Date('x')])}),
            (): Gen => ({schema: Vts.error(), sample: () => new Error('e')}),
            (): Gen => ({schema: Vts.regexp(), sample: () => /x/u}),
            (): Gen => ({schema: Vts.true(), sample: () => true}),
            (): Gen => ({schema: Vts.equal('fix'), sample: () => 'fix'}),
            (): Gen => ({schema: Vts.enum(Color), sample: () => choose(['red', 'green', 'blue'])}),
            (): Gen => ({schema: Vts.enum(Level), sample: () => choose([0, 1, 2, 'low'])}),
            (): Gen => ({schema: Vts.instanceof(Map), sample: () => new Map()})
        ])();
    }

    return choose<() => Gen>([
        (): Gen => {
            const e = genSchema(r, depth - 1);
            return {schema: Vts.array(e.schema), sample: () => Array.from({length: Math.floor(r() * 4)}, e.sample)};
        },
        (): Gen => {
            const a = genSchema(r, depth - 1);
            const b = genSchema(r, depth - 1);
            return {schema: Vts.or([a.schema, b.schema]), sample: () => (r() < 0.5 ? a : b).sample()};
        },
        (): Gen => {
            const v = genSchema(r, depth - 1);
            return {
                schema: Vts.object2(Vts.string({test: (k) => k !== 'bad'}), v.schema),
                sample: () => ({k1: v.sample(), [r() < 0.1 ? 'bad' : 'k2']: v.sample()})
            };
        },
        (): Gen => {
            const items: Record<string, Schema<unknown>> = {};
            const samplers: Record<string, () => unknown> = {};
            const n = 1 + Math.floor(r() * 4);

            for (let i = 0; i < n; i++) {
                const key = choose(KEYS);
                const g = genSchema(r, depth - 1);
                const kind = r();

                if (kind < 0.25) {
                    items[key] = Vts.optional(g.schema);
                } else if (kind < 0.35) {
                    items[key] = Vts.discriminator(g.schema);
                } else {
                    items[key] = g.schema;
                }

                samplers[key] = g.sample;
            }

            const options = choose([
                undefined,
                {objectSchema: {strict: false}},
                {objectSchema: {ignoreAdditionalItems: true}}
            ]);

            return {
                schema: Vts.object(items, options),
                sample: (): unknown => {
                    const out: Record<string, unknown> = {};

                    for (const [key, s] of Object.entries(samplers)) {
                        if (r() < 0.9) {
                            out[key] = s();
                        }
                    }

                    return out;
                }
            };
        }
    ])();
};

/**
 * Mutate data randomly (deep)
 */
const mutate = (r: () => number, value: unknown, arrayExtras: boolean): unknown => {
    const p = r();

    if (p < 0.03) {
        return pick(r, [1, 'x', null, undefined, [], {}, true, new Date(), /y/u]);
    }

    if (Array.isArray(value)) {
        const arr = value.map((v) => mutate(r, v, arrayExtras));

        if (r() < 0.03) {
            // sparse array, optionally with an extra property: vts semantics of Object.entries()
            const sparse: unknown[] = [...arr];
            sparse.length += 2;

            if (arrayExtras) {
                (sparse as unknown as Record<string, unknown>).extra = pick(r, [1, 'x']);
            }

            return sparse;
        }

        return arr;
    }

    if (value !== null && typeof value === 'object' && value.constructor === Object) {
        const out: Record<string, unknown> = {};

        for (const [k, v] of Object.entries(value)) {
            out[k] = mutate(r, v, arrayExtras);
        }

        if (r() < 0.05) {
            out[pick(r, ['extra', 'toString', 'a'])] = 1;
        }

        if (r() < 0.03) {
            return Object.assign(Object.create({inherited: 1}) as object, out);
        }

        return out;
    }

    return value;
};

const run = (fn: () => boolean): boolean | 'throws' => {
    try {
        return fn();
    } catch {
        return 'throws';
    }
};

describe('VtsSchemaCompiler', () => {
    it.each([
        {arrays: 'exact' as const, arrayExtras: true},
        // 'index' does not check own non-index array properties, so the data has none
        {arrays: 'index' as const, arrayExtras: false}
    ])('gives the same result and the same errors as vts (random schemas and data, arrays: $arrays)', ({arrays, arrayExtras}) => {
        const r = rng(4242);
        let valid = 0;
        let invalid = 0;
        let thrown = 0;
        let divergedOnVtsThrow = 0;

        for (let s = 0; s < 1500; s++) {
            const gen = genSchema(r, 4);
            const compiled = VtsSchemaCompiler.compile(gen.schema, {arrays: arrays});

            for (let d = 0; d < 20; d++) {
                const data = mutate(r, gen.sample(), arrayExtras);
                const callOptions: ObjectSchemaOptions | undefined = pick(r, [undefined, undefined, {objectSchema: {strict: false}}, {objectSchema: {ignoreAdditionalItems: true}}]);

                const expectedErrors: SchemaErrors = [];
                const expected = run(() => gen.schema.validate(data, expectedErrors, callOptions));
                const actualErrors: SchemaErrors = [];
                const actual = run(() => compiled.validate(data, actualErrors, callOptions));

                // vts throws on an invalid data key named like an Object.prototype member (e.g. "toString",
                // addErrors() finds the inherited function). Only there may the compiled path differ: inside
                // an or() whose other branch matches, it answers true where vts throws.
                if (expected === 'throws' && actual === true) {
                    divergedOnVtsThrow++;
                    continue;
                }

                expect(actual).toEqual(expected);
                expect(actualErrors).toEqual(expectedErrors);
                expect(run(() => compiled.check(data, callOptions))).toEqual(expected);

                if (expected === 'throws') {
                    thrown++;
                } else if (expected) {
                    valid++;
                } else {
                    invalid++;
                }
            }
        }

        // the run must cover both paths substantially
        expect(valid).toBeGreaterThan(3000);
        expect(invalid).toBeGreaterThan(3000);
        expect(thrown).toBeGreaterThan(0);
        expect(divergedOnVtsThrow).toBeLessThan(thrown);
    });

    it('freezes the structure: a later change throws instead of validating against an old structure', () => {
        const items = {a: Vts.string()};
        const schema = Vts.object(items);
        VtsSchemaCompiler.compile(schema);

        expect(() => {
            (items as Record<string, unknown>).b = Vts.number();
        }).toThrow(TypeError);

        expect(() => {
            (schema as unknown as Record<string, unknown>)._schemaItems = {};
        }).toThrow(TypeError);

        const types: Schema<unknown>[] = [Vts.string()];
        const or = Vts.or(types);
        VtsSchemaCompiler.compile(or);

        expect(() => types.push(Vts.number())).toThrow(TypeError);
    });

    it('reads options and enum objects on every call', () => {
        const options = {objectSchema: {strict: true}};
        const schema = Vts.object({}, options);
        const compiled = VtsSchemaCompiler.compile(schema);

        expect(compiled.validate([], [])).toBe(false);
        options.objectSchema.strict = false;
        expect(compiled.validate([], [])).toBe(true);

        const lookup: Record<string, string> = {a: 'A'};
        const enumSchema = Vts.enum(lookup);
        const compiledEnum = VtsSchemaCompiler.compile(enumSchema);

        expect(compiledEnum.validate('B', [])).toBe(false);
        lookup.b = 'B';
        expect(compiledEnum.validate('B', [])).toBe(true);

        const stringOptions: {test?: (s: string) => boolean;} = {};
        const str = VtsSchemaCompiler.compile(Vts.string(stringOptions));

        expect(str.validate('x', [])).toBe(true);
        stringOptions.test = (v): boolean => v === 'y';
        expect(str.validate('x', [])).toBe(false);
    });

    it('leaves custom schema classes to their own validate()', () => {
        class EvenSchema extends Schema<number> {

            public validate(data: unknown, errors: SchemaErrors): data is number {
                if (typeof data === 'number' && data % 2 === 0) {
                    return true;
                }

                errors.push('not even');
                return false;
            }

        }

        class UpperSchema extends StringSchema {

            public override validate(data: unknown, errors: SchemaErrors): data is string {
                return super.validate(data, errors) && data === data.toUpperCase();
            }

        }

        const schema = Vts.object({n: new EvenSchema(), s: Vts.optional(new UpperSchema())});
        const errors: SchemaErrors = [];

        expect(VtsSchemaCompiler.validate(schema, {n: 2, s: 'AB'}, [])).toBe(true);
        expect(VtsSchemaCompiler.validate(schema, {n: 3, s: 'ab'}, errors)).toBe(false);
        expect(errors).toEqual([{n: ['not even'], s: []}]);
        expect(Object.isFrozen(schema)).toBe(true);

        const custom = new EvenSchema();
        VtsSchemaCompiler.compile(custom);
        expect(Object.isFrozen(custom)).toBe(false);
    });

    it('compiles once per schema', () => {
        const schema = Vts.object({a: Vts.string()});

        expect(VtsSchemaCompiler.compile(schema)).toBe(VtsSchemaCompiler.compile(schema));
    });

    it('chooses the array mode per schema', () => {
        const element = Vts.number();
        const exact = Vts.array(element);
        const fast = VtsSchemaCompiler.prepare(Vts.array(element), {arrays: 'index'});
        const data = Object.assign([1, 2], {extra: 'x'});

        // documented difference: 'index' does not look at own non-index properties
        expect(exact.validate(data, [])).toBe(false);
        expect(VtsSchemaCompiler.validate(exact, data, [])).toBe(false);
        expect(VtsSchemaCompiler.validate(fast, data, [])).toBe(true);

        // holes: vts skips them, 'index' checks undefined and then leaves the answer to vts
        // eslint-disable-next-line no-sparse-arrays
        const holey = [1, , 3];
        expect(VtsSchemaCompiler.validate(fast, holey, [])).toBe(exact.validate(holey, []));

        // the shared element schema compiles in both modes
        expect(VtsSchemaCompiler.validate(fast, [1, 2], [])).toBe(true);
        expect(VtsSchemaCompiler.validate(exact, [1, 'x'], [])).toBe(false);

        // without options the prepared mode is kept, another mode is an error
        expect(VtsSchemaCompiler.compile(fast).getArrayMode()).toBe('index');
        expect(VtsSchemaCompiler.compile(exact).getArrayMode()).toBe('exact');
        expect(() => VtsSchemaCompiler.compile(fast, {arrays: 'exact'})).toThrow(/already compiled/u);
    });

    it('keeps the array mode of a schema prepared with vts SchemaCompiler (vtseditor "Compiled")', () => {
        const schema = SchemaCompiler.prepare(Vts.array(Vts.number()), {arrays: 'index'});

        expect(VtsSchemaCompiler.compile(schema).getArrayMode()).toBe('index');
        expect(VtsSchemaCompiler.validate(schema, Object.assign([1], {extra: 'x'}), [])).toBe(true);
    });

    it('can be disabled', () => {
        const schema = Vts.object({a: Vts.string()});

        VtsSchemaCompiler.setEnabled(false);

        try {
            expect(VtsSchemaCompiler.validate(schema, {a: 'x'}, [])).toBe(true);
            expect(Object.isFrozen(schema)).toBe(false);
        } finally {
            VtsSchemaCompiler.setEnabled(true);
        }
    });
});