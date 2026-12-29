import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {CronExpression} from '../../../src/Utils/Cron/CronExpression.js';
import {CronScheduler} from '../../../src/Utils/Cron/CronScheduler.js';

/**
 * Local date shorthand
 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date => new Date(y, mo - 1, d, h, mi, s);

/**
 * The next n matches after a date
 */
const nextN = (expression: string, from: Date, n: number): Date[] => {
    const cron = new CronExpression(expression);
    const out: Date[] = [];
    let cursor = from;

    for (let i = 0; i < n; i++) {
        const next = cron.next(cursor);

        if (next === null) {
            break;
        }

        out.push(next);
        cursor = next;
    }

    return out;
};

describe('CronExpression', () => {

    it('every 15 minutes (the ServiceJobAbstract default)', () => {
        expect(nextN('*/15 * * * *', at(2026, 12, 29, 10, 7, 30), 3)).toEqual([
            at(2026, 12, 29, 10, 15), at(2026, 12, 29, 10, 30), at(2026, 12, 29, 10, 45)
        ]);
    });

    it('is strictly after the given time', () => {
        expect(new CronExpression('0 * * * *').next(at(2026, 1, 1, 5, 0, 0))).toEqual(at(2026, 1, 1, 6));
    });

    it('daily, weekly and year rollover', () => {
        expect(new CronExpression('15 3 * * *').next(at(2026, 12, 31, 4))).toEqual(at(2027, 1, 1, 3, 15));
        // 2026-12-29 is a Tuesday; 0 = Sunday
        expect(new CronExpression('0 3 * * 0').next(at(2026, 12, 29))).toEqual(at(2027, 1, 3, 3));
        expect(new CronExpression('0 3 * * 7').next(at(2026, 12, 29))).toEqual(at(2027, 1, 3, 3));
        expect(new CronExpression('0 0 1 1 *').next(at(2026, 6, 1))).toEqual(at(2027, 1, 1));
    });

    it('lists, ranges, steps and names', () => {
        expect(nextN('0 9-17/4 * * MON-FRI', at(2026, 12, 26), 4)).toEqual([
            at(2026, 12, 28, 9), at(2026, 12, 28, 13), at(2026, 12, 28, 17), at(2026, 12, 29, 9)
        ]);
        expect(nextN('5,35 1 * JAN,jul *', at(2026, 6, 15), 3)).toEqual([at(2026, 7, 1, 1, 5), at(2026, 7, 1, 1, 35), at(2026, 7, 2, 1, 5)]);
        // 1/2 = 1,3,5,7 — 7 is Sunday (node-schedule)
        expect(nextN('0 0 * * 1/2', at(2026, 12, 27), 4)).toEqual([at(2026, 12, 28), at(2026, 12, 30), at(2027, 1, 1), at(2027, 1, 3)]);
    });

    it('day-of-month OR day-of-week when both are restricted (Vixie cron)', () => {
        // the 1st of the month or any Friday
        expect(nextN('0 0 1 * FRI', at(2026, 12, 28), 3)).toEqual([at(2027, 1, 1), at(2027, 1, 8), at(2027, 1, 15)]);
        expect(nextN('0 0 13 * 5', at(2027, 1, 9), 2)).toEqual([at(2027, 1, 13), at(2027, 1, 15)]);
    });

    it('six fields: seconds', () => {
        expect(nextN('*/20 * * * * *', at(2026, 1, 1, 0, 0, 5), 3)).toEqual([at(2026, 1, 1, 0, 0, 20), at(2026, 1, 1, 0, 0, 40), at(2026, 1, 1, 0, 1, 0)]);
    });

    it('leap day and an impossible date', () => {
        expect(new CronExpression('0 0 29 2 *').next(at(2026, 3, 1))).toEqual(at(2028, 2, 29));
        expect(new CronExpression('0 0 30 2 *').next(at(2026, 1, 1))).toBeNull();
    });

    it('rejects malformed expressions', () => {
        for (const bad of ['', '* * * *', '* * * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8',
            '*/0 * * * *', '5-1 * * * *', 'x * * * *', '1-2-3 * * * *', '1/2/3 * * * *', ', * * * *', '* * * FOO *']) {
            expect(CronExpression.isValid(bad), bad).toBe(false);
        }

        expect(() => new CronExpression('61 * * * *')).toThrow(/minute '61' is out of range 0-59/u);
    });

});

describe('CronExpression across DST (Europe/Berlin)', () => {

    const tz = process.env.TZ;

    beforeEach(() => {
        process.env.TZ = 'Europe/Berlin';
    });

    afterEach(() => {
        process.env.TZ = tz;
    });

    it('hourly runs stay hourly over the spring-forward gap (02:00 does not exist on 2026-03-29)', () => {
        const runs = nextN('0 * * * *', at(2026, 3, 29, 0, 30), 3);

        expect(runs.map((d) => d.getHours())).toEqual([1, 3, 4]);
        expect(runs[1].getTime() - runs[0].getTime()).toBe(3_600_000);
    });

    it('a daily 02:30 job runs at 03:30 on the spring-forward day instead of being dropped', () => {
        expect(nextN('30 2 * * *', at(2026, 3, 28, 12), 2)).toEqual([at(2026, 3, 29, 3, 30), at(2026, 3, 30, 2, 30)]);
    });

    it('an hourly job runs in both 02:00 hours of the fall-back day (2026-10-25), always forwards', () => {
        const runs = nextN('17 * * * *', at(2026, 10, 25, 0, 30), 4);

        expect(runs.map((d) => d.getHours())).toEqual([1, 2, 2, 3]);
        expect(runs[2].getTime() - runs[1].getTime()).toBe(3_600_000);
    });

    it('a daily 02:00 job runs once on the fall-back day', () => {
        const runs = nextN('0 2 * * *', at(2026, 10, 24, 12), 2);

        expect(runs[1].getTime() - runs[0].getTime()).toBe(25 * 3_600_000);
    });

});

describe('CronScheduler', () => {

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(at(2026, 12, 29, 10, 7, 30));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('fires at the planned times with the planned fire date', async() => {
        const fired: Date[] = [];
        const scheduler = new CronScheduler('*/15 * * * *', (date) => {
            fired.push(date);
        });

        expect(scheduler.nextInvocation()).toEqual(at(2026, 12, 29, 10, 15));

        await vi.advanceTimersByTimeAsync(31 * 60_000);

        expect(fired).toEqual([at(2026, 12, 29, 10, 15), at(2026, 12, 29, 10, 30)]);
        expect(scheduler.nextInvocation()).toEqual(at(2026, 12, 29, 10, 45));
        scheduler.cancel();
    });

    it('cancel stops further ticks', async() => {
        const callback = vi.fn();
        const scheduler = new CronScheduler('* * * * *', callback);

        await vi.advanceTimersByTimeAsync(60_000);
        scheduler.cancel();
        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(callback).toHaveBeenCalledTimes(1);
        expect(scheduler.nextInvocation()).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('a throwing or rejecting callback does not stop the schedule', async() => {
        let calls = 0;
        const scheduler = new CronScheduler('* * * * *', async() => {
            calls++;
            throw new Error('boom');
        });

        await vi.advanceTimersByTimeAsync(3 * 60_000);

        expect(calls).toBe(3);
        scheduler.cancel();
    });

    it('waits beyond the setTimeout limit (yearly job)', async() => {
        vi.setSystemTime(at(2026, 2, 1));
        const callback = vi.fn();
        const scheduler = new CronScheduler('0 0 1 1 *', callback);

        // 334 days ahead, far beyond the ~24.8 day setTimeout limit
        await vi.advanceTimersByTimeAsync(at(2027, 1, 1).getTime() - Date.now() - 1_000);
        expect(callback).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(2_000);
        expect(callback).toHaveBeenCalledWith(at(2027, 1, 1));
        scheduler.cancel();
    });

    it('rejects a malformed expression', () => {
        expect(() => new CronScheduler('bad', () => undefined)).toThrow(/Invalid cron expression/u);
    });

});