/* eslint-disable max-classes-per-file */
import {ConfigOptions, DefaultArgs, ProviderEntry} from 'figtree-schemas';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import TransportStream from 'winston-transport';
import {BackendApp} from '../../../src/Application/BackendApp.js';
import {ILoggerTransportProvider} from '../../../src/Logger/ILoggerTransportProvider.js';
import {Logger} from '../../../src/Logger/Logger.js';
import {LoggerTransportProviders} from '../../../src/Logger/LoggerTransportProviders.js';
import {LoggerTransportProviderType} from '../../../src/Logger/LoggerTransportProviderType.js';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';

/**
 * Transport that records the messages it receives
 */
class MemoryTransport extends TransportStream {

    public readonly messages: string[] = [];

    public closed = false;

    public override log(info: {message: string;}, next: () => void): void {
        this.messages.push(info.message);
        next();
    }

    public override close(): void {
        this.closed = true;
    }

}

class TransportProvider implements ILoggerTransportProvider {

    public constructor(private readonly _name: string, private readonly _transports: TransportStream[] | Error) {}

    public getName(): string {
        return this._name;
    }

    public getTitle(): string {
        return this._name;
    }

    public getType(): string {
        return LoggerTransportProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: this._name, title: this._name};
    }

    public async getTransports(): Promise<TransportStream[]> {
        if (this._transports instanceof Error) {
            throw this._transports;
        }

        return this._transports;
    }

}

class TransportOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, ILoggerTransportProvider> {

    public constructor(private readonly _providers: ILoggerTransportProvider[]) {
        super();
    }

    public getName(): string {
        return 'TransportOnLoadEvent';
    }

    public async getProviders(): Promise<ILoggerTransportProvider[]> {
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
        super('logger-transport-test');
    }

    public async initLogger(): Promise<void> {
        await this._initLoggerFromPlugins();
    }

    public closeLogger(): void {
        this._closePluginLoggerTransports();
    }

}

const withProviders = (...providers: ILoggerTransportProvider[]): void => {
    new TestPluginManager('test').injectEvent(new TransportOnLoadEvent(providers));
};

describe('LoggerTransportProviders', () => {

    beforeEach(() => {
        TestPluginManager.reset();
    });

    afterEach(() => {
        TestPluginManager.reset();
    });

    it('collects the transports of all providers and skips a failing one', async() => {
        const a = new MemoryTransport();
        const b = new MemoryTransport();
        withProviders(
            new TransportProvider('p1', [a]),
            new TransportProvider('broken', new Error('no api key')),
            new TransportProvider('p2', [b])
        );

        expect(await new LoggerTransportProviders().getProvidersTransports()).toEqual([a, b]);
    });

});

describe('BackendApp plugin logger transports', () => {

    beforeEach(() => {
        TestPluginManager.reset();
    });

    afterEach(() => {
        TestPluginManager.reset();
    });

    it('adds the transports to the logger once and removes and closes them on shutdown', async() => {
        const transport = new MemoryTransport();
        withProviders(new TransportProvider('p1', [transport, transport]));
        const app = new TestBackendApp();

        await app.initLogger();
        await app.initLogger();

        expect(Logger.getLogger().transports.filter((t) => t === transport)).toHaveLength(1);

        Logger.getLogger().error('plugin transport receives this');
        expect(transport.messages).toContain('plugin transport receives this');

        app.closeLogger();

        expect(Logger.getLogger().transports).not.toContain(transport);
        expect(transport.closed).toBe(true);

        Logger.getLogger().error('not after shutdown');
        expect(transport.messages).not.toContain('not after shutdown');
    });

    it('is a no-op without a plugin manager', async() => {
        const before = Logger.getLogger().transports.length;

        await new TestBackendApp().initLogger();

        expect(Logger.getLogger().transports).toHaveLength(before);
    });

});