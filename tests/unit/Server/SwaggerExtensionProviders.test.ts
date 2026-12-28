/* eslint-disable max-classes-per-file */
import express from 'express';
import {ProviderEntry} from 'figtree-schemas';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {APluginEvent} from '../../../src/Plugins/APluginEvent.js';
import {PluginManager} from '../../../src/Plugins/PluginManager.js';
import {AProviderOnLoadEvent} from '../../../src/Provider/AProviderOnLoadEvent.js';
import {HealthRoute} from '../../../src/Server/HttpServer/Routes/HealthRoute.js';
import {SwaggerUIRoute} from '../../../src/Server/HttpServer/Routes/SwaggerUIRoute.js';
import {ISwaggerExtensionProvider, SwaggerExtension} from '../../../src/Server/HttpServer/Swagger/ISwaggerExtensionProvider.js';
import {SwaggerExtensionProviderType} from '../../../src/Server/HttpServer/Swagger/SwaggerExtensionProviderType.js';

class ExtensionProvider implements ISwaggerExtensionProvider {

    public constructor(private readonly _name: string, private readonly _extension: SwaggerExtension | Error) {}

    public getName(): string {
        return this._name;
    }

    public getTitle(): string {
        return this._name;
    }

    public getType(): string {
        return SwaggerExtensionProviderType;
    }

    public getProviderEntry(): ProviderEntry {
        return {name: this._name, title: this._name};
    }

    public async getSwaggerExtension(): Promise<SwaggerExtension> {
        if (this._extension instanceof Error) {
            throw this._extension;
        }

        return this._extension;
    }

}

class ExtensionOnLoadEvent extends AProviderOnLoadEvent<ProviderEntry, ISwaggerExtensionProvider> {

    public constructor(private readonly _providers: ISwaggerExtensionProvider[]) {
        super();
    }

    public getName(): string {
        return 'ExtensionOnLoadEvent';
    }

    public async getProviders(): Promise<ISwaggerExtensionProvider[]> {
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

/**
 * Fresh swagger route with host-defined tag, server and security scheme
 */
class TestSwaggerUIRoute extends SwaggerUIRoute {

    public constructor() {
        super();
        this._openApiSpec.tags = [{name: 'health', description: 'host'}];
        this._openApiSpec.servers = [{url: 'https://api.example'}];
        this._openApiSpec.components = {securitySchemes: {cookieAuth: {type: 'apiKey', in: 'cookie', name: 'sid'}}};
    }

}

const withProviders = (...providers: ISwaggerExtensionProvider[]): void => {
    new TestPluginManager('test').injectEvent(new ExtensionOnLoadEvent(providers));
};

describe('SwaggerUIRoute plugin extensions', () => {

    let swagger: TestSwaggerUIRoute;

    beforeEach(() => {
        TestPluginManager.reset();
        (SwaggerUIRoute as unknown as {_instance: SwaggerUIRoute | null;})._instance = null;
        swagger = new TestSwaggerUIRoute();
        (SwaggerUIRoute as unknown as {_instance: SwaggerUIRoute | null;})._instance = swagger;
        new HealthRoute('swagger-test').getExpressRouter();
    });

    afterEach(() => {
        TestPluginManager.reset();
        (SwaggerUIRoute as unknown as {_instance: SwaggerUIRoute | null;})._instance = null;
    });

    it('adds plugin tags, servers, security schemes and requirements; the host wins', async() => {
        withProviders(new ExtensionProvider('p1', {
            tags: [{name: 'health', description: 'plugin'}, {name: 'mail'}],
            servers: [{url: 'https://api.example'}, {url: 'https://mail.example'}],
            securitySchemes: {cookieAuth: {type: 'http', scheme: 'basic'}, bearer: {type: 'http', scheme: 'bearer'}},
            security: [{bearer: []}]
        }));

        const spec = await swagger.getSpec();

        expect(spec.tags).toEqual([{name: 'health', description: 'host'}, {name: 'mail'}]);
        expect(spec.servers.map((s: {url: string;}) => s.url)).toEqual(['https://api.example', 'https://mail.example']);
        expect(spec.components.securitySchemes.cookieAuth.type).toBe('apiKey');
        expect(spec.components.securitySchemes.bearer).toEqual({type: 'http', scheme: 'bearer'});
        expect(spec.security).toEqual([{bearer: []}]);
        expect(spec.paths).toHaveProperty('/json/v1/health');
    });

    it('does not accumulate plugin entries over repeated requests', async() => {
        withProviders(new ExtensionProvider('p1', {tags: [{name: 'mail'}], security: [{bearer: []}]}));

        await swagger.getSpec();
        const spec = await swagger.getSpec();

        expect(spec.tags.filter((t: {name: string;}) => t.name === 'mail')).toHaveLength(1);
        expect(spec.security).toHaveLength(1);
    });

    it('skips a failing provider and works without a plugin manager', async() => {
        withProviders(new ExtensionProvider('broken', new Error('x')), new ExtensionProvider('p2', {tags: [{name: 'mail'}]}));
        expect((await swagger.getSpec()).tags.map((t: {name: string;}) => t.name)).toEqual(['health', 'mail']);

        TestPluginManager.reset();
        expect((await swagger.getSpec()).tags.map((t: {name: string;}) => t.name)).toEqual(['health']);
    });

    it('serves the swagger UI', async() => {
        withProviders(new ExtensionProvider('p1', {tags: [{name: 'mail'}]}));
        const app = express();
        app.use(swagger.getExpressRouter());

        const res = await request(app).get('/swagger').redirects(1);

        expect(res.status).toBe(200);
        expect(res.text).toContain('swagger-ui');
    });

});