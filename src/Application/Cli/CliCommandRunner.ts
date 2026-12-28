import {ServiceStatus} from 'figtree-schemas';
import {Logger} from '../../Logger/Logger.js';
import {ServiceManager} from '../../Service/ServiceManager.js';
import {CliCommand, CliCommandContext} from './CliCommand.js';

/**
 * Parsed command line after the command separator
 */
export type CliCommandLine = {
    name: string | null;
    args: string[];
    flags: Record<string, string | boolean>;
};

/**
 * Parses and runs a CLI command of the host app.
 */
export class CliCommandRunner {

    /**
     * Name that lists the available commands
     */
    public static readonly HELP = 'help';

    protected readonly _commands = new Map<string, CliCommand>();

    /**
     * Constructor; earlier commands win on a duplicate name
     * @param {CliCommand[]} commands
     */
    public constructor(commands: CliCommand[]) {
        for (const command of commands) {
            if (this._commands.has(command.name)) {
                Logger.getLogger().warn('CliCommandRunner: skipping command "%s" — the name is already used', command.name);
                continue;
            }

            this._commands.set(command.name, command);
        }
    }

    /**
     * Parse `<name> <args...> --flag=value --bool -abc`
     * @param {string[]} argv
     * @return {CliCommandLine}
     */
    public static parse(argv: string[]): CliCommandLine {
        const line: CliCommandLine = {name: null, args: [], flags: {}};

        for (const arg of argv) {
            if (arg.startsWith('--') && arg.length > 2) {
                const index = arg.indexOf('=');

                if (index === -1) {
                    line.flags[arg.slice(2)] = true;
                } else {
                    line.flags[arg.slice(2, index)] = arg.slice(index + 1);
                }
            } else if (arg.startsWith('-') && arg.length > 1) {
                for (const flag of arg.slice(1)) {
                    line.flags[flag] = true;
                }
            } else if (line.name === null) {
                line.name = arg;
            } else {
                line.args.push(arg);
            }
        }

        return line;
    }

    /**
     * Registered command names, sorted
     * @return {string[]}
     */
    public getNames(): string[] {
        return [...this._commands.keys()].sort();
    }

    /**
     * Run the command named in `argv` and return the exit code. Without a
     * name or with `help` the commands are listed (exit code 0); an unknown
     * name lists them too (exit code 1).
     * @param {string[]} argv arguments after the command separator
     * @param {ServiceManager} serviceManager
     * @return {number}
     */
    public async run(argv: string[], serviceManager: ServiceManager): Promise<number> {
        const line = CliCommandRunner.parse(argv);

        if (line.name === null || line.name === CliCommandRunner.HELP) {
            this._printHelp();
            return 0;
        }

        const command = this._commands.get(line.name);

        if (command === undefined) {
            console.error(`Unknown command "${line.name}".`);
            this._printHelp();
            return 1;
        }

        const started: string[] = [];

        try {
            for (const name of command.services ?? []) {
                // eslint-disable-next-line no-await-in-loop -- services start in dependency order
                await this._startWithDependencies(serviceManager, name, started, new Set());
            }

            const ctx: CliCommandContext = {args: line.args, flags: line.flags, serviceManager: serviceManager};
            const code = await command.run(ctx);

            return typeof code === 'number' ? code : 0;
        } catch (err) {
            console.error(`Command "${line.name}" failed:`, err);
            return 1;
        } finally {
            await this._stopStarted(serviceManager, started);
        }
    }

    /**
     * Print the command list
     * @protected
     */
    protected _printHelp(): void {
        const names = this.getNames();

        if (names.length === 0) {
            console.log('No commands available.');
            return;
        }

        console.log('Commands (node <app> -- <command> [args] [--flags]):');

        for (const name of names) {
            const description = this._commands.get(name)?.description;
            console.log(`  ${name}${description ? `  ${description}` : ''}`);
        }
    }

    /**
     * Start a service after its dependencies; remembers what it started
     * @param {ServiceManager} serviceManager
     * @param {string} name
     * @param {string[]} started
     * @param {Set<string>} visiting
     * @protected
     */
    protected async _startWithDependencies(
        serviceManager: ServiceManager,
        name: string,
        started: string[],
        visiting: Set<string>
    ): Promise<void> {
        const service = serviceManager.getByName(name);

        if (service === null) {
            throw new Error(`Service not found: ${name}`);
        }

        if (service.getStatus() === ServiceStatus.Success) {
            return;
        }

        if (visiting.has(name)) {
            throw new Error(`Circular service dependency: ${name}`);
        }

        visiting.add(name);

        for (const dependency of service.getServiceDependencies()) {
            // eslint-disable-next-line no-await-in-loop -- dependencies start in order
            await this._startWithDependencies(serviceManager, dependency, started, visiting);
        }

        await serviceManager.start(name);

        if (service.getStatus() !== ServiceStatus.Success) {
            throw new Error(`Service could not be started: ${name}`);
        }

        started.push(name);
    }

    /**
     * Stop the services started for the command, last started first
     * @param {ServiceManager} serviceManager
     * @param {string[]} started
     * @protected
     */
    protected async _stopStarted(serviceManager: ServiceManager, started: string[]): Promise<void> {
        for (const name of [...started].reverse()) {
            if (serviceManager.getByName(name)?.getStatus() !== ServiceStatus.Success) {
                continue;
            }

            try {
                // eslint-disable-next-line no-await-in-loop -- reverse dependency order
                await serviceManager.stop(name);
            } catch (err) {
                Logger.getLogger().warn('CliCommandRunner: stopping service "%s" failed', name, err);
            }
        }
    }

}