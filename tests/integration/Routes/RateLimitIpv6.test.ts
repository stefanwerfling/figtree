import express, {Express} from 'express';
import request from 'supertest';
import {beforeEach, describe, expect, it} from 'vitest';
import {createBruteForceProtection} from '../../../src/Server/HttpServer/Routes/BruteForceProtection.js';

/**
 * express-rate-limit >= 8 keys IPv6 clients by their /56 subnet, so rotating
 * addresses inside one allocation does not reset the counter.
 */
describe('rate limit keys with the SharedStore store', () => {

    let app: Express;
    let name = 0;

    const hit = async(ip: string): Promise<number> => (await request(app).get('/').set('X-Forwarded-For', ip)).status;

    beforeEach(() => {
        app = express();
        app.set('trust proxy', true);
        app.use(createBruteForceProtection({name: `ipv6-test-${++name}`, limit: 2}));
        app.get('/', (_req, res) => {
            res.send('ok');
        });
    });

    it('counts IPv6 addresses of one /56 subnet together', async() => {
        expect(await hit('2001:db8:1:1100::1')).toBe(200);
        expect(await hit('2001:db8:1:11ff::2')).toBe(200);
        expect(await hit('2001:db8:1:1122::3')).toBe(429);

        // another /56
        expect(await hit('2001:db8:1:2200::1')).toBe(200);
    });

    it('counts IPv4 addresses one by one', async() => {
        expect(await hit('10.0.0.1')).toBe(200);
        expect(await hit('10.0.0.1')).toBe(200);
        expect(await hit('10.0.0.1')).toBe(429);
        expect(await hit('10.0.0.2')).toBe(200);
    });

});