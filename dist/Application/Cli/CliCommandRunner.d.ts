import { ServiceManager } from '../../Service/ServiceManager.js';
import { CliCommand } from './CliCommand.js';
export type CliCommandLine = {
    name: string | null;
    args: string[];
    flags: Record<string, string | boolean>;
};
export declare class CliCommandRunner {
    static readonly HELP = "help";
    protected readonly _commands: Map<string, CliCommand>;
    constructor(commands: CliCommand[]);
    static parse(argv: string[]): CliCommandLine;
    getNames(): string[];
    run(argv: string[], serviceManager: ServiceManager): Promise<number>;
    protected _printHelp(): void;
    protected _startWithDependencies(serviceManager: ServiceManager, name: string, started: string[], visiting: Set<string>): Promise<void>;
    protected _stopStarted(serviceManager: ServiceManager, started: string[]): Promise<void>;
}
