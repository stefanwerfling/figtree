import { ServiceStatus } from 'figtree-schemas';
import { Logger } from '../../Logger/Logger.js';
export class CliCommandRunner {
    static HELP = 'help';
    _commands = new Map();
    constructor(commands) {
        for (const command of commands) {
            if (this._commands.has(command.name)) {
                Logger.getLogger().warn('CliCommandRunner: skipping command "%s" — the name is already used', command.name);
                continue;
            }
            this._commands.set(command.name, command);
        }
    }
    static parse(argv) {
        const line = { name: null, args: [], flags: {} };
        for (const arg of argv) {
            if (arg.startsWith('--') && arg.length > 2) {
                const index = arg.indexOf('=');
                if (index === -1) {
                    line.flags[arg.slice(2)] = true;
                }
                else {
                    line.flags[arg.slice(2, index)] = arg.slice(index + 1);
                }
            }
            else if (arg.startsWith('-') && arg.length > 1) {
                for (const flag of arg.slice(1)) {
                    line.flags[flag] = true;
                }
            }
            else if (line.name === null) {
                line.name = arg;
            }
            else {
                line.args.push(arg);
            }
        }
        return line;
    }
    getNames() {
        return [...this._commands.keys()].sort();
    }
    async run(argv, serviceManager) {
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
        const started = [];
        try {
            for (const name of command.services ?? []) {
                await this._startWithDependencies(serviceManager, name, started, new Set());
            }
            const ctx = { args: line.args, flags: line.flags, serviceManager: serviceManager };
            const code = await command.run(ctx);
            return typeof code === 'number' ? code : 0;
        }
        catch (err) {
            console.error(`Command "${line.name}" failed:`, err);
            return 1;
        }
        finally {
            await this._stopStarted(serviceManager, started);
        }
    }
    _printHelp() {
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
    async _startWithDependencies(serviceManager, name, started, visiting) {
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
            await this._startWithDependencies(serviceManager, dependency, started, visiting);
        }
        await serviceManager.start(name);
        if (service.getStatus() !== ServiceStatus.Success) {
            throw new Error(`Service could not be started: ${name}`);
        }
        started.push(name);
    }
    async _stopStarted(serviceManager, started) {
        for (const name of [...started].reverse()) {
            if (serviceManager.getByName(name)?.getStatus() !== ServiceStatus.Success) {
                continue;
            }
            try {
                await serviceManager.stop(name);
            }
            catch (err) {
                Logger.getLogger().warn('CliCommandRunner: stopping service "%s" failed', name, err);
            }
        }
    }
}
//# sourceMappingURL=CliCommandRunner.js.map