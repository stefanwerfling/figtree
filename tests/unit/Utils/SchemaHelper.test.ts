import {describe, expect, it} from 'vitest';
import {Vts} from 'vts';
import {SchemaHelper} from '../../../src/Utils/SchemaHelper.js';

enum Color {
    red = 'red',
    green = 'green'
}

describe('SchemaHelper.convertSchemaToSwagger', () => {

    it('lists the enum values', () => {
        expect(SchemaHelper.convertSchemaToSwagger(Vts.enum(Color, {description: 'color'}))).toEqual({
            type: 'string',
            description: 'color',
            oneOf: [{const: 'red', description: 'red'}, {const: 'green', description: 'green'}]
        });
    });

    it('describes the element type of arrays', () => {
        expect(SchemaHelper.convertSchemaToSwagger(Vts.array(Vts.object({id: Vts.number()})))).toEqual({
            type: 'array',
            description: undefined,
            items: {type: 'object', description: undefined, required: ['id'], properties: {id: {type: 'number', description: undefined}}}
        });
    });

    it('keeps objects with enum and array members', () => {
        const swagger = SchemaHelper.convertSchemaToSwagger(Vts.object({c: Vts.enum(Color), tags: Vts.array(Vts.string())}));

        expect(swagger.properties.c.oneOf.map((o: {const: string;}) => o.const)).toEqual(['red', 'green']);
        expect(swagger.properties.tags.items).toEqual({type: 'string', description: undefined});
    });

});