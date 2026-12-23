import {afterEach, describe, expect, it, vi} from 'vitest';
import {DBBatchWriteService} from '../../../src/Application/Services/DBBatchWriteService.js';
import {DBBatchInserter} from '../../../src/Db/MariaDb/DBBatchInserter.js';

const fakeRepo = (fail: () => boolean = () => false): {batches: unknown[][]; repository: () => Promise<any>;} => {
    const batches: unknown[][] = [];
    const repo = {
        insert: vi.fn(async(rows: unknown[]) => {
            if (fail()) {
                throw new Error('db down');
            }
            batches.push(rows);
        })
    };

    return {batches: batches, repository: async(): Promise<any> => repo};
};

describe('DBBatchInserter', () => {

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('writes pending rows in chunks', async() => {
        const {batches, repository} = fakeRepo();
        const inserter = new DBBatchInserter<{n: number;}>('t1', repository, {chunk: 2});

        for (let n = 0; n < 5; n++) {
            inserter.add({n: n});
        }

        await inserter.flush();

        expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
        expect(inserter.pending()).toBe(0);
    });

    it('keeps the rows when the insert fails', async() => {
        let down = true;
        const {batches, repository} = fakeRepo(() => down);
        const inserter = new DBBatchInserter<{n: number;}>('t2', repository);

        inserter.add({n: 1});
        await inserter.flush();
        expect(inserter.pending()).toBe(1);

        down = false;
        await inserter.flush();
        expect(batches).toEqual([[{n: 1}]]);
    });

    it('drops new rows above maxPending', () => {
        const {repository} = fakeRepo();
        const inserter = new DBBatchInserter<{n: number;}>('t3', repository, {maxPending: 2});

        inserter.add({n: 1});
        inserter.add({n: 2});
        inserter.add({n: 3});

        expect(inserter.pending()).toBe(2);
        expect(inserter.dropped()).toBe(1);
    });

    it('DBBatchWriteService flushes on stop', async() => {
        const {batches, repository} = fakeRepo();
        const inserter = new DBBatchInserter<{n: number;}>('t4', repository);
        const service = new DBBatchWriteService(60_000);

        await service.start();
        inserter.add({n: 7});
        await service.stop();

        expect(batches).toContainEqual([{n: 7}]);
    });

});