import {beforeAll, describe, expect, it} from 'vitest';
import bodyParser from 'body-parser';
import express, {Application} from 'express';
import session from 'express-session';
import request from 'supertest';
import {ServiceRoute} from '../../../src/Server/HttpServer/Routes/ServiceRoute.js';

/**
 * Every ServiceRoute endpoint must check its own ACL right. The login check
 * records the right it is asked for and denies, so no handler runs.
 */
describe('ServiceRoute ACL rights', () => {

    let app: Application;
    const asked: string[] = [];

    beforeAll(() => {
        const denyAndRecord = async(_req: unknown, res: express.Response, aclRight?: string): Promise<boolean> => {
            asked.push(aclRight ?? '<none>');
            res.status(403).json({statusCode: 'forbidden'});
            return false;
        };

        app = express();
        app.use(bodyParser.json());
        app.use(session({secret: 'test', resave: false, saveUninitialized: false}));
        app.use(new ServiceRoute('acl-test', denyAndRecord, {
            status: 'right-status',
            start: 'right-start',
            stop: 'right-stop',
            invoke: 'right-invoke',
            clusterStatus: 'right-cluster'
        }).getExpressRouter());
    });

    const cases: [method: 'get' | 'post', path: string, right: string][] = [
        ['get', '/json/v1/service/status', 'right-status'],
        ['post', '/json/v1/service/start', 'right-start'],
        ['post', '/json/v1/service/stop', 'right-stop'],
        ['post', '/json/v1/service/invoke', 'right-invoke'],
        ['get', '/json/v1/service/status/cluster', 'right-cluster'],
        ['get', '/json/v1/service/jobs/cluster', 'right-cluster']
    ];

    it.each(cases)('%s %s checks %s', async(method, path, right) => {
        asked.length = 0;

        const res = await request(app)[method](path).send({name: 'x'});

        expect(res.status).toBe(403);
        expect(asked).toEqual([right]);
    });

});