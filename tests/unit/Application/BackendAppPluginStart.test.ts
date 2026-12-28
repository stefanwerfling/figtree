/* eslint-disable max-classes-per-file */
import {ConfigOptions, DefaultArgs, ProviderEntry, ServiceStatus} from 'figtree-schemas';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {PluginService} from '../../../src/Application/Services/PluginService.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';
import {IServiceProvider, ServiceProviderService} from '../../../src/Service/IServiceProvider.js';
import {ServiceAbstract} from '../../../src/Service/ServiceAbstract.js';
import {ServiceProviderType} from '../../../src/Service/ServiceProviderType.js';

/**
 * Service that records its start calls
 */
class RecordingService extends ServiceAbstract {

    public starts = 0;

    public constructor(name: string, private readonly _log: string[]) {
        super(name);
    }

    public override async start(): Promise<void> {
        this.starts++;
        this._log.push(`start:${this.getServiceName()}`);
        this._status = ServiceStatus.Success;
    }

}

/**
 * Plugin contributing one service
 */
class PluginServiceProvider implements IServiceProvider {

    public constructor(private readonly _service: ServiceAbstract) {}

    public getName(): string {
        return 'plugin-services';
    }

    public getTitle(): string {
        return 'plugin-services';
    }

    public getType(): string {
        return ServiceProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: 'plugin-services', title: 'plugin-services'};
    }

    public getServices(): ServiceProviderService[] {
        return [{service: this._service}];
    }

}

class PluginOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, IServiceProvider> {

    public constructor(private readonly _provider: IServiceProvider) {
        super();
    }

    public getName(): string {
        return 'PluginOnLoadEvent';
    }

    public async getProviders(): Promise<IServiceProvider[]> {
        return [this._provider];
    }

}

/**
 * PluginService whose start() does what a real plugin does in onEnable():
 * register its provider events with the PluginManager.
 */
class FakePluginService extends PluginService {

    public starts = 0;

    public constructor(private readonly _log: string[], private readonly _contributed: ServiceAbstract) {
        super('plugin-start-test');
    }

    public override async start(): Promise<void> {
        this.starts++;
        this._log.push('start:plugin');
        const manager = this.getPluginManager() as unknown as {_events: Map<string, unknown[]>;};
        manager._events.set('fake-plugin', [new PluginOnLoadEvent(new PluginServiceProvider(this._contributed))]);
        this._status = ServiceStatus.Success;
    }

}

/**
 * Runs the service part of BackendApp.start() without config, logger and exit hooks
 */
class TestBackendApp extends BackendApp<DefaultArgs, ConfigOptions> {

    public log: string[] = [];

    public host = new RecordingService('host', this.log);

    public contributed = new RecordingService('from-plugin', this.log);

    public plugin = new FakePluginService(this.log, this.contributed);

    public constructor() {
        super('plugin-start-test');
    }

    protected override async _initServices(): Promise<void> {
        this._serviceManager.add(this.plugin);
        this._serviceManager.add(this.host);
    }

    public async startServices(): Promise<void> {
        await this._initServices();
        await this._startPluginServices();
        await this._initServicesFromPlugins();
        await this._serviceManager.startAll();
        this._serviceManager.stopMonitor();
    }

}

describe('BackendApp starts plugins before collecting plugin providers', () => {

    beforeEach(() => {
        (PluginManager as unknown as {_instance: PluginManager | null;})._instance = null;
    });

    afterEach(() => {
        (PluginManager as unknown as {_instance: PluginManager | null;})._instance = null;
    });

    it('registers and starts a service contributed by a plugin', async() => {
        const app = new TestBackendApp();

        await app.startServices();

        expect(app.contributed.starts).toBe(1);
        expect(app.contributed.getStatus()).toBe(ServiceStatus.Success);
    });

    it('starts the PluginService exactly once and keeps the start order', async() => {
        const app = new TestBackendApp();

        await app.startServices();

        expect(app.plugin.starts).toBe(1);
        expect(app.log).toEqual(['start:plugin', 'start:host', 'start:from-plugin']);
    });

});