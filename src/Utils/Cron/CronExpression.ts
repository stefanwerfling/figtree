/**
 * Field limits
 */
type CronField = {
    name: string;
    min: number;
    max: number;
    names?: string[];
};

const SECOND: CronField = {name: 'second', min: 0, max: 59};
const MINUTE: CronField = {name: 'minute', min: 0, max: 59};
const HOUR: CronField = {name: 'hour', min: 0, max: 23};
const DAY_OF_MONTH: CronField = {name: 'day of month', min: 1, max: 31};
const MONTH: CronField = {
    name: 'month',
    min: 1,
    max: 12,
    names: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
};
const DAY_OF_WEEK: CronField = {name: 'day of week', min: 0, max: 7, names: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']};

/**
 * Search limit for `next()` — an expression like `0 0 30 2 *` never matches
 */
const MAX_SEARCH_YEARS = 8;

/**
 * Cron expression (local time), the format of node-schedule / Vixie cron:
 * `[second] minute hour day-of-month month day-of-week`.
 *
 * Per field: `*`, a number, a range `a-b`, a list `a,b,c`, a step `* /n`, `a-b/n`, `a/n`; month and day-of-week
 * also take names (`JAN`, `MON`); day-of-week 0 and 7 are Sunday. When day-of-month and day-of-week are both
 * restricted, a day matching either one matches (Vixie cron).
 */
export class CronExpression {

    protected readonly _seconds: ReadonlySet<number>;

    protected readonly _minutes: ReadonlySet<number>;

    protected readonly _hours: ReadonlySet<number>;

    protected readonly _daysOfMonth: ReadonlySet<number>;

    protected readonly _months: ReadonlySet<number>;

    protected readonly _daysOfWeek: ReadonlySet<number>;

    protected readonly _domRestricted: boolean;

    protected readonly _dowRestricted: boolean;

    /**
     * Parse an expression
     * @param {string} expression
     * @throws {Error} on a malformed expression
     */
    public constructor(public readonly expression: string) {
        const parts = expression.trim().split(/\s+/u);

        if (parts.length !== 5 && parts.length !== 6) {
            throw new Error(`Invalid cron expression '${expression}': expected 5 or 6 fields, got ${parts.length}`);
        }

        if (parts.length === 5) {
            parts.unshift('0');
        }

        const [second, minute, hour, dom, month, dow] = parts;

        this._seconds = CronExpression._parseField(second, SECOND, expression);
        this._minutes = CronExpression._parseField(minute, MINUTE, expression);
        this._hours = CronExpression._parseField(hour, HOUR, expression);
        this._daysOfMonth = CronExpression._parseField(dom, DAY_OF_MONTH, expression);
        this._months = CronExpression._parseField(month, MONTH, expression);

        const dows = new Set(CronExpression._parseField(dow, DAY_OF_WEEK, expression));

        if (dows.delete(7)) {
            dows.add(0);
        }

        this._daysOfWeek = dows;
        this._domRestricted = !CronExpression._isWildcard(dom);
        this._dowRestricted = !CronExpression._isWildcard(dow);
    }

    /**
     * True when the expression parses
     * @param {string} expression
     * @return {boolean}
     */
    public static isValid(expression: string): boolean {
        try {
            // eslint-disable-next-line no-new
            new CronExpression(expression);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * The first matching time strictly after `after` (second precision), or null when none within the search limit
     * @param {Date} after
     * @return {Date|null}
     */
    public next(after: Date = new Date()): Date | null {
        // absolute: a local setter would map an ambiguous time (repeated DST hour) back to its first occurrence
        const date = new Date((Math.floor(after.getTime() / 1000) * 1000) + 1000);

        const limit = after.getFullYear() + MAX_SEARCH_YEARS;

        while (date.getFullYear() <= limit) {
            if (!this._months.has(date.getMonth() + 1)) {
                date.setMonth(date.getMonth() + 1, 1);
                date.setHours(0, 0, 0);
                continue;
            }

            if (!this._matchesDay(date)) {
                date.setDate(date.getDate() + 1);
                date.setHours(0, 0, 0);
                continue;
            }

            if ((!this._hours.has(date.getHours()) && !this._matchesSkippedHour(date)) || this._isRepeatedFixedHour(date)) {
                CronExpression._nextHour(date);
                continue;
            }

            // minutes and seconds advance on the absolute clock: a repeated local hour (DST end) is walked through
            // twice, like node-schedule does
            if (!this._minutes.has(date.getMinutes())) {
                date.setTime(date.getTime() + ((60 - date.getSeconds()) * 1000));
                continue;
            }

            if (!this._seconds.has(date.getSeconds())) {
                date.setTime(date.getTime() + 1000);
                continue;
            }

            return date;
        }

        return null;
    }

    /**
     * Day matches day-of-month / day-of-week
     * @param {Date} date
     * @return {boolean}
     * @protected
     */
    protected _matchesDay(date: Date): boolean {
        const dom = this._daysOfMonth.has(date.getDate());
        const dow = this._daysOfWeek.has(date.getDay());

        if (this._domRestricted && this._dowRestricted) {
            return dom || dow;
        }

        return dom && dow;
    }

    /**
     * The local hour(s) right before `date`'s hour were skipped by a DST change (e.g. 02:00 → 03:00) and one of
     * them is scheduled: run in the first hour after the gap instead of dropping the day (node-schedule behaviour)
     * @param {Date} date
     * @return {boolean}
     * @protected
     */
    protected _matchesSkippedHour(date: Date): boolean {
        const hourStart = new Date(date.getTime());
        hourStart.setMinutes(0, 0, 0);

        const before = new Date(hourStart.getTime() - 1).getHours();

        for (let h = (before + 1) % 24; h !== date.getHours(); h = (h + 1) % 24) {
            if (this._hours.has(h)) {
                return true;
            }
        }

        return false;
    }

    /**
     * `date` lies in the second pass of a repeated local hour (DST end) and the hour field is restricted: a job at a
     * fixed hour runs once that night, only an every-hour job runs in both passes (node-schedule behaviour)
     * @param {Date} date
     * @return {boolean}
     * @protected
     */
    protected _isRepeatedFixedHour(date: Date): boolean {
        if (this._hours.size === 24) {
            return false;
        }

        return new Date(date.getTime() - 3_600_000).getHours() === date.getHours();
    }

    /**
     * Advance to the start of the next hour. Uses the absolute clock, so a DST change (repeated or skipped local
     * hour) never makes the search stand still.
     * @param {Date} date
     * @protected
     */
    protected static _nextHour(date: Date): void {
        const hour = date.getHours();
        date.setMinutes(0, 0, 0);

        do {
            date.setTime(date.getTime() + 3_600_000);
        } while (date.getHours() === hour);
    }

    /**
     * `*` or `?` (with or without a step of 1)
     * @param {string} field
     * @return {boolean}
     * @protected
     */
    protected static _isWildcard(field: string): boolean {
        return field === '*' || field === '?' || field === '*/1';
    }

    /**
     * Parse one field into the set of allowed values
     * @param {string} field
     * @param {CronField} spec
     * @param {string} expression for error messages
     * @return {Set<number>}
     * @protected
     */
    protected static _parseField(field: string, spec: CronField, expression: string): Set<number> {
        const values = new Set<number>();
        const fail = (reason: string): Error => new Error(`Invalid cron expression '${expression}': ${spec.name} '${field}' ${reason}`);

        for (const part of field.split(',')) {
            const [range, stepText, ...rest] = part.split('/');

            if (rest.length > 0 || range === '') {
                throw fail('is malformed');
            }

            let step = 1;

            if (stepText !== undefined) {
                if (!(/^\d+$/u).test(stepText) || Number(stepText) === 0) {
                    throw fail('has an invalid step');
                }

                step = Number(stepText);
            }

            let from: number;
            let to: number;

            // day-of-week 7 is an alias of 0: a wildcard stops at Saturday
            const max = spec.name === DAY_OF_WEEK.name ? 6 : spec.max;

            if (range === '*' || range === '?') {
                from = spec.min;
                to = max;
            } else if (range.includes('-')) {
                const [a, b, ...more] = range.split('-');

                if (more.length > 0) {
                    throw fail('has an invalid range');
                }

                from = CronExpression._parseValue(a, spec, fail);
                to = CronExpression._parseValue(b, spec, fail);

                if (from > to) {
                    throw fail('has a reversed range');
                }
            } else {
                from = CronExpression._parseValue(range, spec, fail);
                // `a/n` means from a to the end (day-of-week up to 7 = Sunday, like node-schedule)
                to = stepText === undefined ? from : spec.max;
            }

            for (let v = from; v <= to; v += step) {
                values.add(v);
            }
        }

        return values;
    }

    /**
     * Parse a number or a name
     * @param {string} text
     * @param {CronField} spec
     * @param {Function} fail
     * @return {number}
     * @protected
     */
    protected static _parseValue(text: string, spec: CronField, fail: (reason: string) => Error): number {
        let value: number;

        if ((/^\d+$/u).test(text)) {
            value = Number(text);
        } else {
            const index = spec.names?.indexOf(text.toUpperCase()) ?? -1;

            if (index === -1) {
                throw fail(`has an invalid value '${text}'`);
            }

            value = spec.name === MONTH.name ? index + 1 : index;
        }

        if (value < spec.min || value > spec.max) {
            throw fail(`is out of range ${spec.min}-${spec.max}`);
        }

        return value;
    }

}