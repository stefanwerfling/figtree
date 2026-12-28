import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Vts} from 'vts';
import {Config} from '../../../src/Config/Config.js';

const Schema = Vts.object({name: Vts.string()});

class TestConfig extends Config<any> {

    public constructor() {
        super(Schema);
    }

}

const VARS = ['FT_ENVFILE_A', 'FT_ENVFILE_B', 'FT_ENVFILE_SET'];

describe('Config.load with .env files', () => {

    let dir: string;
    let cwd: string;
    let configFile: string;

    beforeEach(async() => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-envfile-'));
        cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'figtree-envfile-cwd-'));
        configFile = path.join(dir, 'config.json');
        await fs.writeFile(configFile, JSON.stringify({name: 'app'}));
        vi.spyOn(process, 'cwd').mockReturnValue(cwd);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(async() => {
        vi.restoreAllMocks();

        for (const name of VARS) {
            delete process.env[name];
        }

        await fs.rm(dir, {recursive: true, force: true});
        await fs.rm(cwd, {recursive: true, force: true});
    });

    it('loads the .env next to the config file with useEnv', async() => {
        await fs.writeFile(path.join(dir, '.env'), 'FT_ENVFILE_A=from-config-dir\n');

        expect(await new TestConfig().load(configFile, true)).toEqual({name: 'app'});
        expect(process.env.FT_ENVFILE_A).toBe('from-config-dir');
    });

    it('also loads the .env of the working directory; the config dir wins on a shared variable', async() => {
        await fs.writeFile(path.join(dir, '.env'), 'FT_ENVFILE_A=from-config-dir\n');
        await fs.writeFile(path.join(cwd, '.env'), 'FT_ENVFILE_A=from-cwd\nFT_ENVFILE_B=only-cwd\n');

        await new TestConfig().load(configFile, true);

        expect(process.env.FT_ENVFILE_A).toBe('from-config-dir');
        expect(process.env.FT_ENVFILE_B).toBe('only-cwd');
    });

    it('does not overwrite variables that are already set (Docker -e / env_file)', async() => {
        process.env.FT_ENVFILE_SET = 'from-docker';
        await fs.writeFile(path.join(dir, '.env'), 'FT_ENVFILE_SET=from-file\n');

        await new TestConfig().load(configFile, true);

        expect(process.env.FT_ENVFILE_SET).toBe('from-docker');
    });

    it('ignores .env files without useEnv', async() => {
        await fs.writeFile(path.join(dir, '.env'), 'FT_ENVFILE_A=from-config-dir\n');

        await new TestConfig().load(configFile);

        expect(process.env.FT_ENVFILE_A).toBeUndefined();
    });

    it('works without any .env file', async() => {
        expect(await new TestConfig().load(configFile, true)).toEqual({name: 'app'});
    });

});