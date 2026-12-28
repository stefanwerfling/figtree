import { Schema } from 'vts';
export declare class Args {
    static readonly COMMAND_SEPARATOR = "--";
    static getAppArgv(): string[];
    static getCommandArgv(): string[] | null;
    static get<T>(schema: Schema<T>): T;
}
