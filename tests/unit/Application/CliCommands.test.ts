/* eslint-disable max-classes-per-file */
import {ConfigOptions, DefaultArgs, ProviderEntry, ServiceStatus} from 'figtree-schemas';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {CliCommand} from '../../../src/Application/Cli/CliCommand.js';
import {CliCommandProviderType} from '../../../src/Application/Cli/CliCommandProviderType.js';
import {CliCommandRunner} from '../../../src/Application/Cli/CliCommandRunner.js';
import {ICliCommandProvider} from '../../../src/Application/Cli/ICliCommandProvider.js';
import {Args} from '../../../src/Env/Args.js';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';
import {ServiceAbstract} from '../../../src/Service/ServiceAbstract.js';
import {ServiceManager} from '../../../src/Service/ServiceManager.js';

/**
 * Service that logs start / stop
 */
class LogService extends ServiceAbstract {

    public constructor(name: string, private readonly _log: string[], dependencies: string[] = []) {
        super(name, dependencies);
    }

    public override async start(): Promise<void> {
        this._log.push(`start:${this.getServiceName()}`);
        this._status = ServiceStatus.Success;
    }

    public override async stop(): Promise<void> {
        this._log.push(`stop:${this.getServiceName()}`);
        this._status = ServiceStatus.None;
    }

}

class CommandProvider implements ICliCommandProvider {

    public constructor(private readonly _commands: CliCommand[]) {}

    public getName(): string {
        return 'commands';
    }

    public getTitle(): string {
        return 'commands';
    }

    public getType(): string {
        return CliCommandProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: 'commands', title: 'commands'};
    }

    public getCommands(): CliCommand[] {
        return this._commands;
    }

}

class CommandOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, ICliCommandProvider> {

    public constructor(private readonly _provider: ICliCommandProvider) {
        super();
    }

    public getName(): string {
        return 'CommandOnLoadEvent';
    }

    public async getProviders(): Promise<ICliCommandProvider[]> {
        return [this._provider];
    }

}

class TestPluginManager extends PluginManager {

    public injectEvent(event: APluginEvent): void {
        this._events.set('test-plugin', [event]);
    }

    public static reset(): void {
        PluginManager._instance = null;
    }

}

class TestBackendApp extends BackendApp<DefaultArgs, ConfigOptions> {

    public constructor(private readonly _hostCommands: CliCommand[], services: ServiceAbstract[] = []) {
        super('cli-commands-test');

        for (const service of services) {
            this._serviceManager.add(service);
        }
    }

    protected override _getCliCommands(): CliCommand[] {
        return this._hostCommands;
    }

    public async runCommand(argv: string[]): Promise<number> {
        return this._runCliCommand(argv);
    }

}

describe('CliCommandRunner.parse', () => {

    it('splits name, positional args and flags', () => {
        expect(CliCommandRunner.parse(['user:create', 'bob', '--role=admin', '--force', '-qv', 'extra'])).toEqual({
            name: 'user:create',
            args: ['bob', 'extra'],
            flags: {role: 'admin', force: true, q: true, v: true}
        });
    });

    it('keeps "=" inside flag values', () => {
        expect(CliCommandRunner.parse(['x', '--filter=a=b']).flags).toEqual({filter: 'a=b'});
    });

});

describe('CliCommandRunner.run', () => {

    let log: string[];
    let sm: ServiceManager;

    beforeEach(() => {
        log = [];
        sm = new ServiceManager();
        sm.add(new LogService('db', log));
        sm.add(new LogService('cache', log, ['db']));
        sm.add(new LogService('http', log, ['db']));
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('starts only the requested services (with dependencies) and stops them afterwards', async() => {
        const runner = new CliCommandRunner([{
            name: 'warm',
            services: ['cache'],
            run: async(ctx): Promise<void> => {
                log.push(`run:${ctx.args.join(',')}`);
            }
        }]);

        expect(await runner.run(['warm', 'a', 'b'], sm)).toBe(0);
        expect(log).toEqual(['start:db', 'start:cache', 'run:a,b', 'stop:cache', 'stop:db']);
    });

    it('returns the exit code of the command, 1 when it throws', async() => {
        const runner = new CliCommandRunner([
            {name: 'three', run: async(): Promise<number> => 3},
            {name: 'boom', services: ['db'], run: async(): Promise<void> => {
                throw new Error('boom');
            }}
        ]);

        expect(await runner.run(['three'], sm)).toBe(3);
        expect(await runner.run(['boom'], sm)).toBe(1);
        // services are stopped even when the command throws
        expect(log).toEqual(['start:db', 'stop:db']);
    });

    it('lists the commands for help / no name (0) and for an unknown name (1)', async() => {
        const runner = new CliCommandRunner([{name: 'b', run: async(): Promise<void> => undefined}, {name: 'a', run: async(): Promise<void> => undefined}]);

        expect(await runner.run([], sm)).toBe(0);
        expect(await runner.run(['help'], sm)).toBe(0);
        expect(await runner.run(['nope'], sm)).toBe(1);
        expect(runner.getNames()).toEqual(['a', 'b']);
    });

    it('fails with exit code 1 when a requested service does not exist', async() => {
        const runner = new CliCommandRunner([{name: 'x', services: ['missing'], run: async(): Promise<void> => undefined}]);

        expect(await runner.run(['x'], sm)).toBe(1);
    });

});

describe('BackendApp CLI commands', () => {

    beforeEach(() => {
        TestPluginManager.reset();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        TestPluginManager.reset();
        vi.restoreAllMocks();
    });

    it('runs plugin commands; a host command wins on the same name', async() => {
        const ran: string[] = [];
        new TestPluginManager('test').injectEvent(new CommandOnLoadEvent(new CommandProvider([
            {name: 'shared', run: async(): Promise<void> => {
                ran.push('plugin:shared');
            }},
            {name: 'plugin-only', run: async(): Promise<void> => {
                ran.push('plugin:only');
            }}
        ])));

        const app = new TestBackendApp([{name: 'shared', run: async(): Promise<void> => {
            ran.push('host:shared');
        }}]);

        await app.runCommand(['shared']);
        await app.runCommand(['plugin-only']);

        expect(ran).toEqual(['host:shared', 'plugin:only']);
    });

    it('stops every service that is still running afterwards', async() => {
        const log: string[] = [];
        const plugin = new LogService('plugin', log);
        await plugin.start();

        const app = new TestBackendApp([{name: 'noop', run: async(): Promise<void> => undefined}], [plugin, new LogService('idle', log)]);

        await app.runCommand(['noop']);

        expect(log).toEqual(['start:plugin', 'stop:plugin']);
    });

});

describe('Args command separator', () => {

    const argv = process.argv;

    afterEach(() => {
        process.argv = argv;
    });

    it('splits the app arguments from the command', () => {
        process.argv = ['node', 'app.js', '--config=c.json', '--', 'user:create', '--name=bob'];

        expect(Args.getAppArgv()).toEqual(['--config=c.json']);
        expect(Args.getCommandArgv()).toEqual(['user:create', '--name=bob']);
    });

    it('has no command without the separator', () => {
        process.argv = ['node', 'app.js', '--config=c.json'];

        expect(Args.getAppArgv()).toEqual(['--config=c.json']);
        expect(Args.getCommandArgv()).toBeNull();
    });

});

describe('ServiceManager.stopAll', () => {

    it('only stops running services (no warning for idle ones)', async() => {
        const log: string[] = [];
        const sm = new ServiceManager();
        const running = new LogService('running', log);
        await running.start();
        sm.add(running);
        sm.add(new LogService('idle', log));

        const warn = vi.fn();
        const logger = (await import('../../../src/Logger/Logger.js')).Logger.getLogger();
        const spy = vi.spyOn(logger, 'warn').mockImplementation(warn as never);

        await sm.stopAll();

        expect(log).toEqual(['start:running', 'stop:running']);
        expect(warn).not.toHaveBeenCalled();
        spy.mockRestore();
    });

});