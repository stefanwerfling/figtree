const SECOND = { name: 'second', min: 0, max: 59 };
const MINUTE = { name: 'minute', min: 0, max: 59 };
const HOUR = { name: 'hour', min: 0, max: 23 };
const DAY_OF_MONTH = { name: 'day of month', min: 1, max: 31 };
const MONTH = {
    name: 'month',
    min: 1,
    max: 12,
    names: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
};
const DAY_OF_WEEK = { name: 'day of week', min: 0, max: 7, names: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] };
const MAX_SEARCH_YEARS = 8;
export class CronExpression {
    expression;
    _seconds;
    _minutes;
    _hours;
    _daysOfMonth;
    _months;
    _daysOfWeek;
    _domRestricted;
    _dowRestricted;
    constructor(expression) {
        this.expression = expression;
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
    static isValid(expression) {
        try {
            new CronExpression(expression);
            return true;
        }
        catch {
            return false;
        }
    }
    next(after = new Date()) {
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
    _matchesDay(date) {
        const dom = this._daysOfMonth.has(date.getDate());
        const dow = this._daysOfWeek.has(date.getDay());
        if (this._domRestricted && this._dowRestricted) {
            return dom || dow;
        }
        return dom && dow;
    }
    _matchesSkippedHour(date) {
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
    _isRepeatedFixedHour(date) {
        if (this._hours.size === 24) {
            return false;
        }
        return new Date(date.getTime() - 3_600_000).getHours() === date.getHours();
    }
    static _nextHour(date) {
        const hour = date.getHours();
        date.setMinutes(0, 0, 0);
        do {
            date.setTime(date.getTime() + 3_600_000);
        } while (date.getHours() === hour);
    }
    static _isWildcard(field) {
        return field === '*' || field === '?' || field === '*/1';
    }
    static _parseField(field, spec, expression) {
        const values = new Set();
        const fail = (reason) => new Error(`Invalid cron expression '${expression}': ${spec.name} '${field}' ${reason}`);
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
            let from;
            let to;
            const max = spec.name === DAY_OF_WEEK.name ? 6 : spec.max;
            if (range === '*' || range === '?') {
                from = spec.min;
                to = max;
            }
            else if (range.includes('-')) {
                const [a, b, ...more] = range.split('-');
                if (more.length > 0) {
                    throw fail('has an invalid range');
                }
                from = CronExpression._parseValue(a, spec, fail);
                to = CronExpression._parseValue(b, spec, fail);
                if (from > to) {
                    throw fail('has a reversed range');
                }
            }
            else {
                from = CronExpression._parseValue(range, spec, fail);
                to = stepText === undefined ? from : spec.max;
            }
            for (let v = from; v <= to; v += step) {
                values.add(v);
            }
        }
        return values;
    }
    static _parseValue(text, spec, fail) {
        let value;
        if ((/^\d+$/u).test(text)) {
            value = Number(text);
        }
        else {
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
//# sourceMappingURL=CronExpression.js.map