import { CronExpression } from './CronExpression.js';
export type CronSchedulerCallback = (fireDate: Date) => void | Promise<void>;
export declare class CronScheduler {
    protected readonly _cron: CronExpression;
    protected readonly _callback: CronSchedulerCallback;
    protected _timer: NodeJS.Timeout | null;
    protected _next: Date | null;
    protected _cancelled: boolean;
    constructor(cron: string | CronExpression, callback: CronSchedulerCallback);
    nextInvocation(): Date | null;
    cancel(): void;
    isCancelled(): boolean;
    protected _plan(after: Date): void;
    protected _arm(): void;
    protected _fire(fireDate: Date): void;
}
