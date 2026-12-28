import {Router} from 'express';
import {Logger} from '../../../Logger/Logger.js';
import {PluginManager} from '../../../Plugins/PluginManager.js';
import {SchemaHelper} from '../../../Utils/SchemaHelper.js';
import {SwaggerExtension} from '../Swagger/ISwaggerExtensionProvider.js';
import {SwaggerExtensionProviders} from '../Swagger/SwaggerExtensionProviders.js';
import {DefaultRouteMethodeDescription} from './DefaultRoute.js';
import {IDefaultRoute} from './IDefaultRoute.js';
import swaggerUi from 'swagger-ui-express';

/**
 * Swagger UI Route
 */
export class SwaggerUIRoute implements IDefaultRoute {

    /**
     * Instance
     * @protected
     */
    protected static _instance: SwaggerUIRoute|null = null;

    /**
     * Return the instance from swagger ui route
     * @return {SwaggerUIRoute}
     */
    public static getInstance(): SwaggerUIRoute {
        if (SwaggerUIRoute._instance === null) {
            SwaggerUIRoute._instance = new SwaggerUIRoute();
        }

        return SwaggerUIRoute._instance;
    }

    /**
     * Has an instance
     * @return {boolean}
     */
    public static hasInstance(): boolean {
        return SwaggerUIRoute._instance !== null;
    }

    /**
     * open api spec
     * @protected
     */
    protected _openApiSpec: any = {
        openapi: '3.0.0',
        info: {
            title: '',
            version: ''
        },
        paths: {}
    };

    /**
     * Set info for API
     * @param {string} title
     * @param {string} version
     */
    public setInfo(title: string = 'Dynamische API', version: string = '1.0.0'): void {
        this._openApiSpec.info.title = title;
        this._openApiSpec.info.version = version;
    }

    /**
     * Add route to swagger
     * @param {string} url
     * @param {string} method
     * @param {DefaultRouteMethodeDescription} description
     * @protected
     */
    protected _addRouteToSwagger<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >(url: string, method: string, description: DefaultRouteMethodeDescription<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >): void {
        let swagUrl = url;
        const spec = {
            summary: description.description,
            tags: description.tags === undefined ? undefined : description.tags,
            requestBody: undefined as undefined | object,
            responses: undefined as undefined | object,
            parameters: undefined as undefined | object[]
        };

        const parameters: object[] = [];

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

        // add path with spec
        this._openApiSpec.paths[swagUrl] ||= {};
        this._openApiSpec.paths[swagUrl][method] = spec;
    }

    /**
     * Register post
     * @param {string} url
     * @param {DefaultRouteMethodeDescription} description
     */
    public registerPost<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >(url: string, description: DefaultRouteMethodeDescription<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >): void {
        this._addRouteToSwagger(url, 'post', description);
    }

    /**
     * Register get
     * @param {string} url
     * @param {DefaultRouteMethodeDescription} description
     */
    public registerGet<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >(url: string, description: DefaultRouteMethodeDescription<
        Header,
        Query,
        Path,
        Cookies,
        Body,
        ResponseBody,
        ResponseHeader,
        Session,
        SessionUser
    >): void {
        this._addRouteToSwagger(url, 'get', description);
    }

    /**
     * Return the OpenAPI document: the registered routes plus the additions of
     * all `ISwaggerExtensionProvider` plugins. Built as a copy, so repeated
     * calls do not accumulate plugin entries.
     * @return {object}
     */
    public async getSpec(): Promise<Record<string, any>> {
        const spec = structuredClone(this._openApiSpec) as Record<string, any>;

        if (!PluginManager.hasInstance()) {
            return spec;
        }

        let extensions: SwaggerExtension[];

        try {
            extensions = await new SwaggerExtensionProviders().getProvidersExtensions();
        } catch (err) {
            Logger.getLogger().warn('SwaggerUIRoute::getSpec: failed to load plugin swagger extensions', err);
            return spec;
        }

        for (const extension of extensions) {
            SwaggerUIRoute._mergeExtension(spec, extension);
        }

        return spec;
    }

    /**
     * Merge one plugin extension into the spec; existing entries win
     * @param {Record<string, any>} spec
     * @param {SwaggerExtension} extension
     * @protected
     */
    protected static _mergeExtension(spec: Record<string, any>, extension: SwaggerExtension): void {
        for (const tag of extension.tags ?? []) {
            spec.tags ??= [];

            if (!spec.tags.some((t: {name: string;}) => t.name === tag.name)) {
                spec.tags.push(structuredClone(tag));
            }
        }

        for (const server of extension.servers ?? []) {
            spec.servers ??= [];

            if (!spec.servers.some((s: {url: string;}) => s.url === server.url)) {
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

    /**
     * Return the express router
     * @returns {Router}
     */
    public getExpressRouter(): Router {
        const routes = Router();

        routes.use('/swagger', swaggerUi.serve);
        routes.get('/swagger', (req, res, next) => {
            this.getSpec().then((spec) => {
                // returns the swagger UI html
                swaggerUi.setup(spec)(req, res, next);
            }).catch(next);
        });

        return routes;
    }

}