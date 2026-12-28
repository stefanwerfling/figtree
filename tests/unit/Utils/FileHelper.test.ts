import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable, Stream} from 'node:stream';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {FileHelper} from '../../../src/Utils/FileHelper.js';

describe('FileHelper.create', () => {

    let dir: string;

    beforeEach(async() => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-filehelper-'));
    });

    afterEach(async() => {
        await fs.rm(dir, {recursive: true, force: true});
    });

    it('writes a string and a buffer', async() => {
        await FileHelper.create(path.join(dir, 's.txt'), 'hello');
        await FileHelper.create(path.join(dir, 'b.bin'), Buffer.from([1, 2, 3]));

        expect(await fs.readFile(path.join(dir, 's.txt'), 'utf8')).toBe('hello');
        expect([...await fs.readFile(path.join(dir, 'b.bin'))]).toEqual([1, 2, 3]);
    });

    it('writes a readable stream', async() => {
        const file = path.join(dir, 'r.txt');
        await FileHelper.create(file, Readable.from(['a', 'b', 'c']));

        expect(await fs.readFile(file, 'utf8')).toBe('abc');
    });

    it('rejects a stream that is not readable', async() => {
        await expect(FileHelper.create(path.join(dir, 'x.txt'), new Stream())).rejects.toThrow(TypeError);
    });

});