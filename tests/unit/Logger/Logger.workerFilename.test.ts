import cluster from 'cluster';
import {afterEach, describe, expect, it} from 'vitest';
import {Logger} from '../../../src/Logger/Logger.js';

describe('Logger.workerFilename', () => {

    const descriptor = Object.getOwnPropertyDescriptor(cluster, 'isWorker');
    const role = process.env.WORKER_ROLE;

    afterEach(() => {
        if (descriptor) {
            Object.defineProperty(cluster, 'isWorker', descriptor);
        }

        if (role === undefined) {
            delete process.env.WORKER_ROLE;
        } else {
            process.env.WORKER_ROLE = role;
        }
    });

    it('keeps the name outside a cluster worker', () => {
        expect(Logger.workerFilename('app-%DATE%.log')).toBe('app-%DATE%.log');
    });

    it('inserts role and id in a worker', () => {
        Object.defineProperty(cluster, 'isWorker', {value: true, configurable: true});
        process.env.WORKER_ROLE = 'http';

        expect(Logger.workerFilename('app-%DATE%.log')).toBe(`app-http${process.pid}-%DATE%.log`);
        expect(Logger.workerFilename('app.log')).toBe(`http${process.pid}-app.log`);
    });

});