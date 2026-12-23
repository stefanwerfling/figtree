import {describe, expect, it} from 'vitest';
import {TtlCache} from '../../../src/Utils/TtlCache.js';

describe('TtlCache', () => {

    it('loads once within the lifetime', async() => {
        const cache = new TtlCache<string, number>(60_000);
        let loads = 0;
        const load = async(): Promise<number> => ++loads;

        expect(await cache.get('a', load)).toBe(1);
        expect(await cache.get('a', load)).toBe(1);
        expect(loads).toBe(1);
    });

    it('loads again after the lifetime', async() => {
        const cache = new TtlCache<string, number>(20);
        let loads = 0;

        await cache.get('a', async() => ++loads);
        await new Promise((resolve) => {
            setTimeout(resolve, 30);
        });

        expect(await cache.get('a', async() => ++loads)).toBe(2);
    });

    it('does not store a load that started before clear()', async() => {
        const cache = new TtlCache<string, string>(60_000);
        let release: () => void = () => undefined;
        const slow = cache.get('a', async() => {
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return 'stale';
        });

        cache.clear();
        release();

        expect(await slow).toBe('stale');
        expect(cache.size()).toBe(0);
        expect(await cache.get('a', async() => 'fresh')).toBe('fresh');
    });

    it('drops the oldest entry above the limit', async() => {
        const cache = new TtlCache<string, string>(60_000, 2);

        await cache.get('a', async() => 'A');
        await cache.get('b', async() => 'B');
        await cache.get('c', async() => 'C');

        expect(cache.size()).toBe(2);
        expect(await cache.get('a', async() => 'A2')).toBe('A2');
    });

    it('delete drops one entry', async() => {
        const cache = new TtlCache<string, string>(60_000);

        await cache.get('a', async() => 'A');
        cache.delete('a');

        expect(await cache.get('a', async() => 'A2')).toBe('A2');
    });

});