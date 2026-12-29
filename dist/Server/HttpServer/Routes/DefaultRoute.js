import { Router } from 'express';
import { HandlerResultType, SchemaDefaultHandlerReturn, StatusCodes } from 'figtree-schemas';
import { Logger } from '../../../Logger/Logger.js';
import { StringHelper } from '../../../Utils/StringHelper.js';
import { VtsSchemaError } from '../../../VtsExtend/VtsSchemaError.js';
import { Session } from '../Session.js';
import path from 'path';
import { VtsSchemaCompiler } from '../../../VtsExtend/VtsSchemaCompiler.js';
import { DefaultRouteCheckUserIsLogin } from './DefaultRouteCheckUser.js';
import { RequestContext } from './RequestContext.js';
import { RouteError } from './RouteError.js';
import { SchemaRouteError } from './SchemaRouteError.js';
import { SwaggerUIRoute } from './SwaggerUIRoute.js';
export class DefaultRoute {
    _routes;
    _uriBase = '/json/';
    _defaultParser = null;
    constructor() {
        this._routes = Router();
    }
    _getUrl(version, base, controller) {
        return path.join(this._uriBase, version, base, controller);
    }
    isSchemaValidate(schema, data, descriptionName, throwError = true) {
        const errors = [];
        if (VtsSchemaCompiler.validate(schema, data, errors)) {
            return true;
        }
        if (throwError) {
            throw new SchemaRouteError(schema, data, errors, descriptionName);
        }
        return false;
    }
    getExpressRouter() {
        return this._routes;
    }
    _get(uriPath, checkUserLogin, handler, description) {
        this._all('get', uriPath, checkUserLogin, handler, description);
    }
    _post(uriPath, checkUserLogin, handler, description) {
        this._all('post', uriPath, checkUserLogin, handler, description);
    }
    _all(method, uriPath, checkUserLogin, handler, description) {
        const cMethod = method.toLowerCase();
        const urls = Array.isArray(uriPath) ? uriPath : [uriPath];
        const routeHandle = async (req, res) => {
            try {
                if (description.useLocalStorage) {
                    RequestContext.getInstance().enterWith(new Map());
                }
                if (typeof checkUserLogin === 'function') {
                    if (!await checkUserLogin(req, res, description.aclRight)) {
                        return;
                    }
                }
                else if (checkUserLogin) {
                    if (!DefaultRouteCheckUserIsLogin(req)) {
                        return;
                    }
                }
                let headers;
                let params;
                let query;
                let cookies;
                let session;
                let body;
                if (description.headerSchema) {
                    if (this.isSchemaValidate(description.headerSchema, req.headers, 'Header')) {
                        headers = req.headers;
                    }
                }
                if (description.pathSchema) {
                    if (this.isSchemaValidate(description.pathSchema, req.params, 'Path')) {
                        params = req.params;
                    }
                }
                if (description.querySchema) {
                    if (this.isSchemaValidate(description.querySchema, req.query, 'Query')) {
                        query = req.query;
                    }
                }
                if (description.cookieSchema) {
                    if (this.isSchemaValidate(description.cookieSchema, req.cookies, 'Cookies')) {
                        cookies = req.cookies;
                    }
                }
                if (description.sessionSchema) {
                    if (this.isSchemaValidate(description.sessionSchema, req.session, 'Session', false)) {
                        session = req.session;
                    }
                    else if (description.sessionInit) {
                        const initialUser = await description.sessionInit();
                        req.session.user = initialUser;
                        if (this.isSchemaValidate(description.sessionSchema, req.session, 'Session2')) {
                            session = req.session;
                        }
                    }
                    else {
                        req.session.user = Session.defaultInitSession();
                        if (this.isSchemaValidate(description.sessionSchema, req.session, 'Session3')) {
                            session = req.session;
                        }
                    }
                }
                if (description.bodySchema) {
                    if (this.isSchemaValidate(description.bodySchema, req.body, 'Body')) {
                        body = req.body;
                    }
                }
                const result = await handler(req, res, {
                    headers: headers,
                    params: params,
                    query: query,
                    cookies: cookies,
                    session: session,
                    body: body
                });
                let resultBody = result;
                if (VtsSchemaCompiler.validate(SchemaDefaultHandlerReturn, result, [])) {
                    switch (result.type) {
                        case HandlerResultType.empty:
                            res.sendStatus(204);
                            return;
                        case HandlerResultType.handled:
                            return;
                        case HandlerResultType.json:
                            resultBody = result.body;
                            break;
                    }
                }
                if (description.responseBodySchema) {
                    if (this.isSchemaValidate(description.responseBodySchema, resultBody, 'responseBodySchema')) {
                        res.status(200).json(resultBody);
                    }
                    else {
                        throw new Error(StringHelper.sprintf('The result have a error in: %s', description.responseBodySchema.describe().description));
                    }
                }
                else if (!res.headersSent) {
                    res.sendStatus(204);
                }
            }
            catch (ie) {
                if (ie instanceof VtsSchemaError) {
                    Logger.getLogger().error(ie.toString());
                }
                if (ie instanceof RouteError) {
                    if (!res.headersSent) {
                        if (ie.asJson()) {
                            res.status(200).json(ie.defaultReturn());
                        }
                        else {
                            res.status(parseInt(ie.getStatus(), 10) ?? 500).send(ie.getRawMsg());
                        }
                    }
                    return;
                }
                Logger.getLogger().error(StringHelper.sprintf('DefaultRoute::_all<%s>::routeHandle: Exception intern, path can not call: %s sessionid: %s error: %e', cMethod, uriPath, req.session.id ?? 'none', ie));
                if (!res.headersSent) {
                    res.status(200).json({
                        statusCode: StatusCodes.INTERNAL_ERROR,
                        msg: 'Internal error, check the server logs.'
                    });
                }
            }
        };
        for (const url of urls) {
            try {
                const active = description.parser ?? this._defaultParser;
                let parsers = [];
                if (active) {
                    parsers = Array.isArray(active) ? active : [active];
                }
                if (parsers.length > 0) {
                    this._routes[cMethod](url, ...parsers, routeHandle);
                }
                else {
                    this._routes[cMethod](url, routeHandle);
                }
                if (SwaggerUIRoute.hasInstance()) {
                    switch (cMethod) {
                        case 'get':
                            SwaggerUIRoute.getInstance().registerGet(url, description);
                            break;
                        case 'post':
                            SwaggerUIRoute.getInstance().registerPost(url, description);
                            break;
                    }
                }
            }
            catch (e) {
                Logger.getLogger().error(StringHelper.sprintf('DefaultRoute::_all<%s>: Exception extern, path can not call: %s error: %e', cMethod, uriPath, e));
            }
        }
    }
}
//# sourceMappingURL=DefaultRoute.js.map