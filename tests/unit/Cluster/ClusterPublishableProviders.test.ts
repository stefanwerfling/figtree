/* eslint-disable max-classes-per-file */
import {ConfigOptions, DefaultArgs, ProviderEntry} from 'figtree-schemas';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {ClusterPublishable} from '../../../src/Cluster/ClusterPublishable.js';
import {ClusterPublishableProviders} from '../../../src/Cluster/ClusterPublishableProviders.js';
import {ClusterPublishableProviderType} from '../../../src/Cluster/ClusterPublishableProviderType.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {IClusterPublishableProvider} from '../../../src/Cluster/IClusterPublishableProvider.js';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

const publishable = (namespace: string, state: unknown): ClusterPublishable => ({
    getNamespace: (): string => namespace,
    serialize: (): unknown => state
});

class PublishableProvider implements IClusterPublishableProvider {

    public constructor(private readonly _name: string, private readonly _items: ClusterPublishable[] | Error) {}

    public getName(): string {
        return this._name;
    }

    public getTitle(): string {
        return this._name;
    }

    public getType(): string {
        return ClusterPublishableProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: this._name, title: this._name};
    }

    public async getPublishables(): Promise<ClusterPublishable[]> {
        if (this._items instanceof Error) {
            throw this._items;
        }

        return this._items;
    }

}

class PublishableOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, IClusterPublishableProvider> {

    public constructor(private readonly _providers: IClusterPublishableProvider[]) {
        super();
    }

    public getName(): string {
        return 'PublishableOnLoadEvent';
    }

    public async getProviders(): Promise<IClusterPublishableProvider[]> {
        return this._providers;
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

    public constructor() {
        super('cluster-publishable-test');
    }

    public async registerFromPlugins(registry: ClusterRegistry): Promise<void> {
        registry.register(this._serviceManager);
        await this._registerClusterPublishablesFromPlugins(registry);
    }

}

const withProviders = (...providers: IClusterPublishableProvider[]): void => {
    new TestPluginManager('test').injectEvent(new PublishableOnLoadEvent(providers));
};

describe('plugin cluster publishables', () => {

    let registry: ClusterRegistry;

    beforeEach(async() => {
        TestPluginManager.reset();
        const store = new IPCSharedStore();
        await store.init();
        registry = new ClusterRegistry(store, {heartbeatMs: 60_000});
    });

    afterEach(async() => {
        await registry.stop();
        TestPluginManager.reset();
    });

    it('collects the publishables of all providers and skips a failing one', async() => {
        const a = publishable('queue', 1);
        const b = publishable('pool', 2);
        withProviders(new PublishableProvider('p1', [a]), new PublishableProvider('broken', new Error('x')), new PublishableProvider('p2', [b]));

        expect(await new ClusterPublishableProviders().getProvidersPublishables()).toEqual([a, b]);
    });

    it('publishes plugin state with the heartbeat', async() => {
        withProviders(new PublishableProvider('p1', [publishable('plugin-queue', {depth: 7})]));

        await new TestBackendApp().registerFromPlugins(registry);
        await registry.start();

        expect(await registry.queryOwn('plugin-queue')).toEqual({depth: 7});
    });

    it('skips a plugin publishable whose namespace is already registered', async() => {
        withProviders(new PublishableProvider('p1', [publishable('service-manager', 'hijacked')]));

        await new TestBackendApp().registerFromPlugins(registry);
        await registry.start();

        expect(registry.getNamespaces()).toEqual(['service-manager']);
        expect(await registry.queryOwn('service-manager')).not.toBe('hijacked');
    });

    it('is a no-op without a plugin manager', async() => {
        await new TestBackendApp().registerFromPlugins(registry);

        expect(registry.getNamespaces()).toEqual(['service-manager']);
    });

});