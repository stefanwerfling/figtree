import { Router } from 'express';
import { Logger } from '../../../Logger/Logger.js';
import { PluginManager } from '../../../Plugins/PluginManager.js';
import { SchemaHelper } from '../../../Utils/SchemaHelper.js';
import { SwaggerExtensionProviders } from '../Swagger/SwaggerExtensionProviders.js';
import swaggerUi from 'swagger-ui-express';
export class SwaggerUIRoute {
    static _instance = null;
    static getInstance() {
        if (SwaggerUIRoute._instance === null) {
            SwaggerUIRoute._instance = new SwaggerUIRoute();
        }
        return SwaggerUIRoute._instance;
    }
    static hasInstance() {
        return SwaggerUIRoute._instance !== null;
    }
    _openApiSpec = {
        openapi: '3.0.0',
        info: {
            title: '',
            version: ''
        },
        paths: {}
    };
    setInfo(title = 'Dynamische API', version = '1.0.0') {
        this._openApiSpec.info.title = title;
        this._openApiSpec.info.version = version;
    }
    _addRouteToSwagger(url, method, description) {
        let swagUrl = url;
        const spec = {
            summary: description.description,
            tags: description.tags === undefined ? undefined : description.tags,
            requestBody: undefined,
            responses: undefined,
            parameters: undefined
        };
        const parameters = [];
        if (description.querySchema) {
            parameters.push(...SchemaHelper.convertSchemaToSwaggerParameter('query', description.querySchema));
        }
        if (description.pathSchema) {
            const pathParameters = SchemaHelper.convertSchemaToSwaggerParameter('path', description.pathSchema);
            for (const param of pathParameters) {
                swagUrl = swagUrl.replace(`:${param.name}`, `{${param.name}}`);
            }
            parameters.push(...pathParameters);
        }
        if (description.headerSchema) {
            parameters.push(...SchemaHelper.convertSchemaToSwaggerParameter('header', description.headerSchema));
        }
        if (description.cookieSchema) {
            parameters.push(...SchemaHelper.convertSchemaToSwaggerParameter('cookie', description.cookieSchema));
        }
        if (parameters.length > 0) {
            spec.parameters = parameters;
        }
        if (description.bodySchema) {
            spec.requestBody = SchemaHelper.convertSchemaToSwaggerRequest(description.bodySchema);
        }
        if (description.responseBodySchema) {
            spec.responses = SchemaHelper.convertSchemaToSwaggerResponse('200', description.responseBodySchema);
        }
        this._openApiSpec.paths[swagUrl] ||= {};
        this._openApiSpec.paths[swagUrl][method] = spec;
    }
    registerPost(url, description) {
        this._addRouteToSwagger(url, 'post', description);
    }
    registerGet(url, description) {
        this._addRouteToSwagger(url, 'get', description);
    }
    async getSpec() {
        const spec = structuredClone(this._openApiSpec);
        if (!PluginManager.hasInstance()) {
            return spec;
        }
        let extensions;
        try {
            extensions = await new SwaggerExtensionProviders().getProvidersExtensions();
        }
        catch (err) {
            Logger.getLogger().warn('SwaggerUIRoute::getSpec: failed to load plugin swagger extensions', err);
            return spec;
        }
        for (const extension of extensions) {
            SwaggerUIRoute._mergeExtension(spec, extension);
        }
        return spec;
    }
    static _mergeExtension(spec, extension) {
        for (const tag of extension.tags ?? []) {
            spec.tags ??= [];
            if (!spec.tags.some((t) => t.name === tag.name)) {
                spec.tags.push(structuredClone(tag));
            }
        }
        for (const server of extension.servers ?? []) {
            spec.servers ??= [];
            if (!spec.servers.some((s) => s.url === server.url)) {
                spec.servers.push(structuredClone(server));
            }
        }
        for (const [name, scheme] of Object.entries(extension.securitySchemes ?? {})) {
            spec.components ??= {};
            spec.components.securitySchemes ??= {};
            if (name in spec.components.securitySchemes) {
                Logger.getLogger().warn('SwaggerUIRoute::getSpec: skipping plugin security scheme "%s" — the name is already used', name);
                continue;
            }
            spec.components.securitySchemes[name] = structuredClone(scheme);
        }
        for (const requirement of extension.security ?? []) {
            spec.security ??= [];
            spec.security.push(structuredClone(requirement));
        }
    }
    getExpressRouter() {
        const routes = Router();
        routes.use('/swagger', swaggerUi.serve);
        routes.get('/swagger', (req, res, next) => {
            this.getSpec().then((spec) => {
                swaggerUi.setup(spec)(req, res, next);
            }).catch(next);
        });
        return routes;
    }
}
//# sourceMappingURL=SwaggerUIRoute.js.map