import {CronExpression} from './CronExpression.js';

/**
 * Tick callback; gets the planned fire date
 */
export type CronSchedulerCallback = (fireDate: Date) => void | Promise<void>;

/**
 * Longest delay setTimeout accepts (~24.8 days); longer waits are chained
 */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Runs a callback at the times of a cron expression (local time). Replaces node-schedule's `scheduleJob`.
 *
 * Ticks do not overlap the planning: the next time is planned right when a tick fires (not when it ends), from the
 * later of the planned time and now — so a tick that comes late (sleeping laptop, blocked event loop) runs once
 * and does not catch up on missed times. Whether a long tick may overlap the next one is up to the callback
 * (ServiceJobAbstract guards that itself).
 */
export class CronScheduler {

    protected readonly _cron: CronExpression;

    protected readonly _callback: CronSchedulerCallback;

    protected _timer: NodeJS.Timeout | null = null;

    protected _next: Date | null = null;

    protected _cancelled = false;

    /**
     * Start scheduling
     * @param {string|CronExpression} cron
     * @param {CronSchedulerCallback} callback errors and rejections are swallowed — handle them in the callback
     * @throws {Error} on a malformed expression
     */
    public constructor(cron: string | CronExpression, callback: CronSchedulerCallback) {
        this._cron = typeof cron === 'string' ? new CronExpression(cron) : cron;
        this._callback = callback;
        this._plan(new Date());
    }

    /**
     * The next planned run, null when cancelled or the expression never matches again
     * @return {Date|null}
     */
    public nextInvocation(): Date | null {
        return this._next === null ? null : new Date(this._next.getTime());
    }

    /**
     * Stop scheduling (a running tick finishes)
     */
    public cancel(): void {
        this._cancelled = true;
        this._next = null;

        if (this._timer !== null) {
            clearTimeout(this._timer);
            this._timer = null;
        }
    }

    /**
     * Is cancelled
     * @return {boolean}
     */
    public isCancelled(): boolean {
        return this._cancelled;
    }

    /**
     * Plan the next tick after `after`
     * @param {Date} after
     * @protected
     */
    protected _plan(after: Date): void {
        if (this._cancelled) {
            return;
        }

        this._next = this._cron.next(after);

        if (this._next === null) {
            return;
        }

        this._arm();
    }

    /**
     * Set the timer for `_next` (chained for delays beyond the setTimeout limit)
     * @protected
     */
    protected _arm(): void {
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

    /**
     * Run a tick and plan the next one
     * @param {Date} fireDate
     * @protected
     */
    protected _fire(fireDate: Date): void {
        this._timer = null;

        if (this._cancelled) {
            return;
        }

        const now = new Date();
        this._plan(now.getTime() > fireDate.getTime() ? now : fireDate);

        try {
            Promise.resolve(this._callback(fireDate)).catch(() => undefined);
        } catch {
            // a synchronous throw must not stop the schedule either
        }
    }

}