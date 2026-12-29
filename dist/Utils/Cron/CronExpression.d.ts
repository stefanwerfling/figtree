type CronField = {
    name: string;
    min: number;
    max: number;
    names?: string[];
};
export declare class CronExpression {
    readonly expression: string;
    protected readonly _seconds: ReadonlySet<number>;
    protected readonly _minutes: ReadonlySet<number>;
    protected readonly _hours: ReadonlySet<number>;
    protected readonly _daysOfMonth: ReadonlySet<number>;
    protected readonly _months: ReadonlySet<number>;
    protected readonly _daysOfWeek: ReadonlySet<number>;
    protected readonly _domRestricted: boolean;
    protected readonly _dowRestricted: boolean;
    constructor(expression: string);
    static isValid(expression: string): boolean;
    next(after?: Date): Date | null;
    protected _matchesDay(date: Date): boolean;
    protected _matchesSkippedHour(date: Date): boolean;
    protected _isRepeatedFixedHour(date: Date): boolean;
    protected static _nextHour(date: Date): void;
    protected static _isWildcard(field: string): boolean;
    protected static _parseField(field: string, spec: CronField, expression: string): Set<number>;
    protected static _parseValue(text: string, spec: CronField, fail: (reason: string) => Error): number;
}
export {};
