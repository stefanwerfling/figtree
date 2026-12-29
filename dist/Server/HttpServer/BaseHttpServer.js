import { StatusCodes } from 'figtree-schemas';
import fs from 'node:fs/promises';
import https from 'https';
import * as http from 'node:http';
import express from 'express';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import session from 'express-session';
import { getClusterSharedStore } from '../../Cluster/getClusterSharedStore.js';
import { ConfigBackend } from '../../Config/ConfigBackend.js';
import { PemHelper } from '../../Crypto/PemHelper.js';
import { Logger } from '../../Logger/Logger.js';
import { PluginManager } from '../../Plugins/PluginManager.js';
import { FileHelper } from '../../Utils/FileHelper.js';
import { CsrfError } from './CsrfError.js';
import { CsrfProtection } from './CsrfProtection.js';
import { HttpMiddlewareProviders } from './HttpMiddlewareProviders.js';
import { SharedStoreSessionStore } from './SharedStoreSessionStore.js';
export class BaseHttpServer {
    static _listenHost = 'localhost';
    static setListenHost(host) {
        BaseHttpServer._listenHost = host;
    }
    static getListenHost() {
        return BaseHttpServer._listenHost;
    }
    _port = 3000;
    _express;
    _server = null;
    _sessionParser = null;
    _realm;
    _publicDir;
    _publicDirBeforeSession = false;
    _routes = [];
    _session;
    _crypt;
    _proxy;
    _csrf;
    _mtls;
    static DEFAULT_BODY_LIMIT = '25mb';
    _bodyLimit;
    constructor(serverInit) {
        if (serverInit.port) {
            this._port = serverInit.port;
        }
        this._realm = serverInit.realm;
        if (serverInit.session) {
            this._session = serverInit.session;
        }
        if (serverInit.proxy) {
            this._proxy = serverInit.proxy;
        }
        if (serverInit.csrf) {
            this._csrf = serverInit.csrf;
        }
        if (serverInit.crypt) {
            this._crypt = serverInit.crypt;
        }
        if (serverInit.mtls) {
            this._mtls = serverInit.mtls;
        }
        if (serverInit.publicDir) {
            this._publicDir = serverInit.publicDir;
            this._publicDirBeforeSession = serverInit.publicDirBeforeSession ?? false;
        }
        if (serverInit.routes) {
            this._routes = serverInit.routes;
        }
        this._bodyLimit = serverInit.bodyLimit ?? BaseHttpServer.DEFAULT_BODY_LIMIT;
    }
    _initSession() {
        if (this._session) {
            this._sessionParser = session({
                name: this._session.cookie_name,
                secret: this._session.secret,
                proxy: true,
                resave: this._session.resave ?? false,
                saveUninitialized: this._session.save_uninitialized ?? true,
                store: this._getSessionStore(),
                cookie: {
                    path: this._session.cookie_path,
                    secure: this._session.secure ?? (this._session.ssl_path !== ''),
                    httpOnly: this._session.http_only ?? true,
                    sameSite: this._session.same_site ?? 'lax',
                    maxAge: this._session.max_age
                }
            });
        }
    }
    _initExpress() {
        this._express = express();
        if (this._proxy) {
            this._express.set('trust proxy', this._proxy.trust);
        }
        this._express.use((req, _, next) => {
            const logger = Logger.getLogger();
            if (logger.isSillyEnabled()) {
                logger.silly('BaseHttpServer::request: Url: %s Protocol: %s Method: %s', req.url, req.protocol, req.method);
            }
            next();
        });
    }
    _initExpressUsePre() {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        if (this._publicDir && this._publicDirBeforeSession) {
            this._assets(this._publicDir);
        }
        this._express.use(bodyParser.urlencoded({ extended: true, limit: this._bodyLimit }));
        this._express.use(bodyParser.json({ limit: this._bodyLimit }));
        this._express.use(cookieParser());
        if (this._session) {
            if (this._sessionParser === null) {
                throw new Error('Session isnt init!');
            }
            this._express.use(this._sessionParser);
        }
        if (this._csrf) {
            if (!this._csrf.cookie && !this._session) {
                throw new Error('CSRF with cookie: false needs the session (set the session option or cookie: true)');
            }
            this._express.use(CsrfProtection.middleware({ cookie: this._csrf.cookie }));
        }
    }
    _initExpressUseAfter() {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        this._express.use((error, request, response, _next) => {
            const err = error instanceof Error ? error : new Error(String(error));
            if (err instanceof SyntaxError && 'body' in err) {
                Logger.getLogger().warn('Invalid JSON received:', err.message);
                const resulte = {
                    statusCode: StatusCodes.INTERNAL_ERROR,
                    msg: 'Invalid JSON payload'
                };
                response.status(400).json(resulte);
                return;
            }
            if (err instanceof CsrfError) {
                Logger.getLogger().warn(`CSRF token rejected: ${request.method} ${request.path}`);
                const resulte = {
                    statusCode: StatusCodes.FORBIDDEN,
                    msg: 'Invalid CSRF token'
                };
                response.status(403).json(resulte);
                return;
            }
            Logger.getLogger().error(err.stack || err.message);
            response.status(500).send('Internal Server Error');
        });
    }
    _initExpressUseMain() {
        if (this._routes.length > 0) {
            this._routesUse(this._routes);
        }
        if (this._publicDir && !this._publicDirBeforeSession) {
            this._assets(this._publicDir);
        }
    }
    _getSessionStore() {
        const sharedStore = getClusterSharedStore();
        if (sharedStore) {
            Logger.getLogger().info('BaseHttpServer::_getSessionStore: using cluster SharedStore for sessions.');
            return new SharedStoreSessionStore(sharedStore);
        }
        const config = ConfigBackend.getInstance().get();
        if (config?.cluster?.enabled) {
            Logger.getLogger().warn('BaseHttpServer::_getSessionStore: cluster.enabled=true but no cluster SharedStore is set up — ' +
                'falling back to MemoryStore (sessions are NOT shared between workers). ' +
                'Call setupClusterRegistryFromConfig() before adding the HttpService.');
        }
        return new session.MemoryStore();
    }
    async setup() {
        this._initExpress();
        await this._initServer();
        this._initSession();
        this._initExpressUsePre();
        await this._initExpressUsePlugins();
        this._initExpressUseMain();
        this._initExpressUseAfter();
    }
    async _initExpressUsePlugins() {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        const handlers = await this._getMiddlewareFromPlugins();
        for (const mw of handlers) {
            this._express.use(mw);
        }
    }
    async _getMiddlewareFromPlugins() {
        if (!PluginManager.hasInstance()) {
            return [];
        }
        try {
            const providers = new HttpMiddlewareProviders();
            return await providers.getProvidersMiddleware();
        }
        catch (err) {
            Logger.getLogger().warn('BaseHttpServer::_getMiddlewareFromPlugins: failed to load plugin middleware', err);
            return [];
        }
    }
    async _initServer() {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        if (this._crypt) {
            const ck = await this._getCertAndKey(this._crypt);
            if (ck) {
                const tlsOptions = {
                    key: ck.key,
                    cert: ck.crt
                };
                if (this._mtls) {
                    tlsOptions.requestCert = true;
                    tlsOptions.ca = this._mtls.ca;
                    tlsOptions.rejectUnauthorized = this._mtls.rejectUnauthorized ?? false;
                }
                this._server = https.createServer(tlsOptions, this._express);
                this._server.on('tlsClientError', (err, atlsSocket) => {
                    const tlsError = err;
                    if (tlsError.reason === 'http request') {
                        const tTlsSocket = atlsSocket;
                        if (tTlsSocket._parent) {
                            tTlsSocket._parent.write('HTTP/1.1 302 Found\n' +
                                `Location: https://${BaseHttpServer._listenHost}:${this._port}`);
                        }
                        Logger.getLogger().error('BaseHttpServer::listen: The client call the Server over HTTP protocol. Please use HTTPS, example: https://%s:%d', BaseHttpServer._listenHost, this._port);
                    }
                });
            }
            else {
                Logger.getLogger().error('BaseHttpServer::listen: Key and Certificate not found for http server!');
            }
        }
        else {
            this._server = http.createServer(this._express);
        }
    }
    _routesUse(routes) {
        routes.forEach((route) => {
            this._express?.use(route.getExpressRouter());
        });
    }
    _assets(publicDir) {
        if (this._express && publicDir !== null) {
            this._express.use(express.static(publicDir));
        }
    }
    async _checkKeyFile(keyFile) {
        if (await FileHelper.fileExist(keyFile)) {
            Logger.getLogger().silly('BaseHttpServer::listen: express certs found in path: %s', this._crypt?.sslPath);
            return true;
        }
        return false;
    }
    async _getCertAndKey(options) {
        if (options.key && options.crt) {
            let strKey;
            let strCrt;
            if (await FileHelper.fileExist(options.key)) {
                strKey = (await fs.readFile(options.key)).toString();
            }
            else if (PemHelper.isPemStr(options.key)) {
                strKey = options.key;
            }
            else {
                return null;
            }
            if (await FileHelper.fileExist(options.crt)) {
                strCrt = (await fs.readFile(options.crt)).toString();
            }
            else if (PemHelper.isPemStr(options.crt)) {
                strCrt = options.crt;
            }
            else {
                return null;
            }
            return {
                key: strKey,
                crt: strCrt
            };
        }
        return null;
    }
    async listen() {
        if (this._server === null) {
            throw new Error('Server isnt init!');
        }
        this._server.listen(this._port, () => {
            const isHttps = this._server instanceof https.Server;
            const protocol = isHttps ? 'https' : 'http';
            Logger.getLogger().info('BaseHttpServer::listen: %s listening on the %s://%s:%d', this._realm, protocol, BaseHttpServer._listenHost, this._port);
        });
    }
    async setupAndListen() {
        await this.setup();
        await this.listen();
    }
    close() {
        if (this._server !== null) {
            this._server.close();
            this._server = null;
        }
    }
    getServer() {
        return this._server;
    }
    getSessionParser() {
        return this._sessionParser;
    }
}
//# sourceMappingURL=BaseHttpServer.js.map