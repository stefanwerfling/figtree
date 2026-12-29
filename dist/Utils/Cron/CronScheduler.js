import { CronExpression } from './CronExpression.js';
const MAX_TIMEOUT_MS = 2_147_483_647;
export class CronScheduler {
    _cron;
    _callback;
    _timer = null;
    _next = null;
    _cancelled = false;
    constructor(cron, callback) {
        this._cron = typeof cron === 'string' ? new CronExpression(cron) : cron;
        this._callback = callback;
        this._plan(new Date());
    }
    nextInvocation() {
        return this._next === null ? null : new Date(this._next.getTime());
    }
    cancel() {
        this._cancelled = true;
        this._next = null;
        if (this._timer !== null) {
            clearTimeout(this._timer);
            this._timer = null;
        }
    }
    isCancelled() {
        return this._cancelled;
    }
    _plan(after) {
        if (this._cancelled) {
            return;
        }
        this._next = this._cron.next(after);
        if (this._next === null) {
            return;
        }
        this._arm();
    }
    _arm() {
        const next = this._next;
        if (next === null) {
            return;
        }
        const delay = next.getTime() - Date.now();
        if (delay > MAX_TIMEOUT_MS) {
            this._timer = setTimeout(() => {
                this._arm();
            }, MAX_TIMEOUT_MS);
            return;
        }
        this._timer = setTimeout(() => {
            this._fire(next);
        }, Math.max(0, delay));
    }
    _fire(fireDate) {
        this._timer = null;
        if (this._cancelled) {
            return;
        }
        const now = new Date();
        this._plan(now.getTime() > fireDate.getTime() ? now : fireDate);
        try {
            Promise.resolve(this._callback(fireDate)).catch(() => undefined);
        }
        catch {
        }
    }
}
//# sourceMappingURL=CronScheduler.js.map