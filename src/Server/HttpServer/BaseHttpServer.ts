import {ConfigBackendOptions, DefaultReturn, StatusCodes} from 'figtree-schemas';
import fs from 'node:fs/promises';
import https from 'https';
import * as http from 'node:http';
import express, {Application, NextFunction, Request, Response} from 'express';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import session, {Store} from 'express-session';
import {getClusterSharedStore} from '../../Cluster/getClusterSharedStore.js';
import {ConfigBackend} from '../../Config/ConfigBackend.js';
import {PemHelper} from '../../Crypto/PemHelper.js';
import {Logger} from '../../Logger/Logger.js';
import {PluginManager} from '../../Plugins/PluginManager.js';
import {FileHelper} from '../../Utils/FileHelper.js';
import {CsrfError} from './CsrfError.js';
import {CsrfProtection} from './CsrfProtection.js';
import {HttpMiddlewareProviders} from './HttpMiddlewareProviders.js';
import {IDefaultRoute} from './Routes/IDefaultRoute.js';
import {SharedStoreSessionStore} from './SharedStoreSessionStore.js';
import {ITlsClientError} from './Tls/ITlsClientError.js';
import {ITlsSocket} from './Tls/ITlsSocket.js';

/**
 * Declare module
 */
declare module 'express-session' {

    interface SessionData {
        user?: unknown;
    }
}

/**
 * BaseHttpServerOptionCrypt
 */
export type BaseHttpServerOptionCrypt = {
    sslPath: string;
    key: string;
    crt: string;
};

/**
 * Base http server option session
 */
export type BaseHttpServerOptionSession = {
    max_age: number;
    ssl_path: string;
    cookie_path: string;
    secret: string;

    /**
     * Name of the session cookie. Defaults to express-session's `connect.sid`
     * when omitted. Set a unique name when several apps run under the same host
     * name: browsers do not separate cookies by port, so two apps with the
     * default name overwrite each other's session (e.g. on localhost).
     */
    cookie_name?: string;

    /**
     * SameSite attribute for the session cookie. Defaults to `'lax'` when
     * omitted — this blocks the cookie from riding cross-site POST requests
     * (CSRF defence) while still allowing top-level navigation. Set `'strict'`
     * for stronger isolation, or `'none'` (requires `secure`) for cross-site
     * embedding. Non-browser clients (native/mobile HTTP) are unaffected.
     */
    same_site?: boolean | 'lax' | 'strict' | 'none';

    /**
     * httpOnly attribute for the session cookie. Defaults to `true` (keeps the
     * cookie out of reach of document.cookie / XSS). Only set false if a client
     * genuinely needs to read the cookie from script.
     */
    http_only?: boolean;

    /**
     * Secure attribute for the session cookie. When omitted it defaults to
     * `ssl_path !== ''` (secure whenever TLS is terminated here). Set true
     * explicitly when TLS is terminated by an upstream proxy.
     */
    secure?: boolean;

    /**
     * express-session `resave`: write unmodified sessions back to the store on
     * every request. Defaults to `false` — only modified sessions are saved,
     * unmodified ones get a (throttled) `touch()`. `true` restores the old
     * behaviour (one store write per request, and a parallel request can
     * overwrite a session change with stale data).
     */
    resave?: boolean;

    /**
     * express-session `saveUninitialized`: store and set a cookie for new
     * sessions that were never modified. Defaults to `true` (every first
     * request gets a session cookie). Set `false` for API servers whose
     * clients do not need a session before login — requests without a session
     * cookie (health checks, bots, static files) then cause no store write and
     * no `Set-Cookie`.
     */
    save_uninitialized?: boolean;
};

/**
 * Base http server option proxy
 */
export type BaseHttpServerOptionProxy = {
    trust: string|boolean|string[];
};

/**
 * Base http server option csrf
 */
export type BaseHttpServerOptionCsrf = {
    cookie: boolean;
};

/**
 * Base http server option mutual TLS. When set (and crypt is configured), the
 * HTTPS server requests a client certificate and verifies it against `ca`. Keep
 * `rejectUnauthorized` false to make mTLS optional (the server captures the peer
 * certificate but still serves clients without one, so an application layer can
 * decide) — set it true to require a trusted client certificate at the transport.
 */
export type BaseHttpServerOptionMutualTls = {
    ca: string|string[];
    rejectUnauthorized?: boolean;
};

/**
 * Base http server options
 */
export type BaseHttpServerOptions = {
    realm: string;
    port?: number;
    routes?: IDefaultRoute[];
    session: BaseHttpServerOptionSession;
    publicDir?: string;
    /**
     * Serve `publicDir` before the body parsers, cookie parser, CSRF, session
     * and plugin middleware (default `false`: after the routes, i.e. behind
     * all of them). Static requests then cost no session-store access and set
     * no session or CSRF cookie.
     *
     * Only enable it when the files in `publicDir` are public: middleware
     * contributed by plugins (e.g. an auth check for an admin UI) does NOT
     * run for them anymore. Security headers (helmet in `HttpServer`) still apply.
     */
    publicDirBeforeSession?: boolean;
    crypt?: BaseHttpServerOptionCrypt;
    proxy?: BaseHttpServerOptionProxy;
    csrf?: BaseHttpServerOptionCsrf;
    mtls?: BaseHttpServerOptionMutualTls;
    /**
     * Maximum request body size for the built-in JSON and urlencoded body
     * parsers, passed straight to body-parser's `limit` option (e.g. `'25mb'`
     * or a byte count). Defaults to {@link BaseHttpServer.DEFAULT_BODY_LIMIT}
     * when omitted — body-parser's own 100 KB default is too small for many
     * real payloads (long JSON documents, forwarded e-mail threads, …), which
     * otherwise fail with a 500 `PayloadTooLargeError`.
     */
    bodyLimit?: string | number;
};

/**
 * BaseHttpCertKey
 */
export type BaseHttpCertKey = {
    key: string;
    crt: string;
};

/**
 * Base http server
 */
export class BaseHttpServer {

    /**
     * List host address
     * @protected
     */
    protected static _listenHost: string = 'localhost';

    /**
     * Set the host address used in the HTTP->HTTPS redirect Location header.
     * Lets an application point the redirect at the real host IP (e.g. from a
     * host-info update) instead of the 'localhost' default.
     * @param {string} host
     */
    public static setListenHost(host: string): void {
        BaseHttpServer._listenHost = host;
    }

    /**
     * Return the host address used in the HTTP->HTTPS redirect Location header.
     * @return {string}
     */
    public static getListenHost(): string {
        return BaseHttpServer._listenHost;
    }

    /**
     * server default port
     * @private
     */
    protected readonly _port: number = 3000;

    /**
     * express object
     * @private
     */
    protected _express?: Application;

    /**
     * Server object
     * @protected
     */
    protected _server: http.Server|null = null;

    /**
     * Server session express parser
     * @protected
     */
    protected _sessionParser: express.RequestHandler|null = null;

    /**
     * realm
     * @private
     */
    protected _realm: string;

    /**
     * public dir
     * @protected
     */
    protected _publicDir?: string;

    /**
     * serve the public dir before session / plugin middleware
     * @protected
     */
    protected _publicDirBeforeSession: boolean = false;

    /**
     * routes
     * @protected
     */
    protected _routes: IDefaultRoute[] = [];

    /**
     * session
     * @protected
     */
    protected readonly _session?: BaseHttpServerOptionSession;

    /**
     * use crypt
     * @private
     */
    protected readonly _crypt?: BaseHttpServerOptionCrypt;

    /**
     * use proxy
     * @protected
     */
    protected readonly _proxy?: BaseHttpServerOptionProxy;

    /**
     * use csrf
     * @protected
     */
    protected readonly _csrf?: BaseHttpServerOptionCsrf;

    /**
     * use mutual TLS (request + verify client certificates)
     * @protected
     */
    protected readonly _mtls?: BaseHttpServerOptionMutualTls;

    /**
     * Default request body limit for the built-in body parsers, used when
     * {@link BaseHttpServerOptions.bodyLimit} is not set. Raised well above
     * body-parser's 100 KB default so large but legitimate payloads are not
     * rejected with a 500 `PayloadTooLargeError`.
     */
    public static readonly DEFAULT_BODY_LIMIT: string = '25mb';

    /**
     * request body limit for the built-in JSON/urlencoded body parsers
     * @protected
     */
    protected readonly _bodyLimit: string | number;

    /**
     * constructor
     * @param {BaseHttpServerOptions} serverInit
     */
    public constructor(serverInit: BaseHttpServerOptions) {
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

    /**
     * init session
     * @protected
     */
    protected _initSession(): void {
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

    /**
     * init express
     * @protected
     */
    protected _initExpress(): void {
        this._express = express();

        if (this._proxy) {
            this._express.set('trust proxy', this._proxy.trust);
        }

        this._express.use((req, _, next) => {
            const logger = Logger.getLogger();

            // winston formats the message before the level filter — check first
            if (logger.isSillyEnabled()) {
                logger.silly('BaseHttpServer::request: Url: %s Protocol: %s Method: %s', req.url, req.protocol, req.method);
            }

            next();
        });
    }

    /**
     * init express use pre
     * @protected
     */
    protected _initExpressUsePre(): void {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        if (this._publicDir && this._publicDirBeforeSession) {
            this._assets(this._publicDir);
        }

        this._express.use(bodyParser.urlencoded({extended: true, limit: this._bodyLimit}));
        this._express.use(bodyParser.json({limit: this._bodyLimit}));
        this._express.use(cookieParser());

        // -------------------------------------------------------------------------------------------------------------

        if (this._session) {
            if (this._sessionParser === null) {
                throw new Error('Session isnt init!');
            }

            this._express.use(this._sessionParser);
        }

        // -------------------------------------------------------------------------------------------------------------

        // after the session: with `cookie: false` the secret lives in the session
        if (this._csrf) {
            if (!this._csrf.cookie && !this._session) {
                throw new Error('CSRF with cookie: false needs the session (set the session option or cookie: true)');
            }

            this._express.use(CsrfProtection.middleware({cookie: this._csrf.cookie}));
        }
    }

    /**
     * init express use after
     * @protected
     */
    protected _initExpressUseAfter(): void {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        // add error handling
        this._express.use((error: any, request: Request, response: Response, _next: NextFunction): void => {
            const err = error instanceof Error ? error : new Error(String(error));

            if (err instanceof SyntaxError && 'body' in err) {
                Logger.getLogger().warn('Invalid JSON received:', err.message);

                const resulte: DefaultReturn = {
                    statusCode: StatusCodes.INTERNAL_ERROR,
                    msg: 'Invalid JSON payload'
                };

                response.status(400).json(resulte);
                return;
            }

            if (err instanceof CsrfError) {
                Logger.getLogger().warn(`CSRF token rejected: ${request.method} ${request.path}`);

                const resulte: DefaultReturn = {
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

    /**
     * init express use main
     * @protected
     */
    protected _initExpressUseMain(): void {
        if (this._routes.length > 0) {
            this._routesUse(this._routes);
        }

        if (this._publicDir && !this._publicDirBeforeSession) {
            this._assets(this._publicDir);
        }
    }

    /**
     * Return the session store.
     *
     * When a cluster SharedStore is set up (`setupClusterRegistryFromConfig()`
     * ran before this server's `setup()`), a `SharedStoreSessionStore` is used,
     * so sessions are shared by all workers (IPC) or all hosts (Redis).
     * Otherwise MemoryStore — sessions are lost on restart and memory grows unbounded in long-running servers.
     * Override in a subclass to use a different persistent store (e.g. connect-pg-simple for PostgreSQL).
     *
     * @example
     * protected _getSessionStore(): Store {
     *     const RedisStore = RedisStoreFactory(session);
     *     return new RedisStore({ client: RedisClient.getInstance().getClient() });
     * }
     *
     * @protected
     * @return {Store}
     */
    protected _getSessionStore(): Store {
        const sharedStore = getClusterSharedStore();

        if (sharedStore) {
            Logger.getLogger().info('BaseHttpServer::_getSessionStore: using cluster SharedStore for sessions.');
            return new SharedStoreSessionStore(sharedStore);
        }

        const config = ConfigBackend.getInstance().get() as ConfigBackendOptions | null;

        if (config?.cluster?.enabled) {
            Logger.getLogger().warn(
                'BaseHttpServer::_getSessionStore: cluster.enabled=true but no cluster SharedStore is set up — ' +
                'falling back to MemoryStore (sessions are NOT shared between workers). ' +
                'Call setupClusterRegistryFromConfig() before adding the HttpService.'
            );
        }

        return new session.MemoryStore();
    }

    /**
     * setup
     * @protected
     */
    public async setup(): Promise<void> {
        this._initExpress();

        // -------------------------------------------------------------------------------------------------------------

        await this._initServer();

        // -------------------------------------------------------------------------------------------------------------

        this._initSession();
        this._initExpressUsePre();
        await this._initExpressUsePlugins();
        this._initExpressUseMain();
        this._initExpressUseAfter();
    }

    /**
     * Install plugin-contributed middleware between the standard pre-route
     * middleware (body, cookies, CSRF, session) and the application routes.
     *
     * Default behavior: queries every registered `IHttpMiddlewareProvider`
     * via the `PluginManager` (no-op if no plugin manager is initialized).
     *
     * Override in a subclass if you want to inject middleware without going
     * through the plugin system, or to filter the provider list.
     *
     * @protected
     */
    protected async _initExpressUsePlugins(): Promise<void> {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        const handlers = await this._getMiddlewareFromPlugins();

        for (const mw of handlers) {
            this._express.use(mw);
        }
    }

    /**
     * Resolve middleware contributed by plugins. Returns an empty array if no
     * plugin manager has been initialized (typical in tests or pure single-process
     * setups without plugins).
     *
     * @protected
     */
    protected async _getMiddlewareFromPlugins(): Promise<express.RequestHandler[]> {
        if (!PluginManager.hasInstance()) {
            return [];
        }

        try {
            const providers = new HttpMiddlewareProviders();
            return await providers.getProvidersMiddleware();
        } catch (err) {
            Logger.getLogger().warn('BaseHttpServer::_getMiddlewareFromPlugins: failed to load plugin middleware', err);
            return [];
        }
    }

    protected async _initServer(): Promise<void> {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        if (this._crypt) {
            const ck = await this._getCertAndKey(this._crypt);

            if (ck) {
                const tlsOptions: https.ServerOptions = {
                    key: ck.key,
                    cert: ck.crt
                };

                // Mutual TLS: request a client certificate and verify it against
                // the configured CA. rejectUnauthorized defaults to false so the
                // server still serves certless clients (optional mTLS) and an
                // application layer decides based on the captured peer certificate.
                if (this._mtls) {
                    tlsOptions.requestCert = true;
                    tlsOptions.ca = this._mtls.ca;
                    tlsOptions.rejectUnauthorized = this._mtls.rejectUnauthorized ?? false;
                }

                this._server = https.createServer(tlsOptions, this._express);

                this._server.on('tlsClientError', (err, atlsSocket) => {
                    const tlsError = err as ITlsClientError;

                    if (tlsError.reason === 'http request') {
                        const tTlsSocket = atlsSocket as ITlsSocket;

                        if (tTlsSocket._parent) {
                            tTlsSocket._parent.write('HTTP/1.1 302 Found\n' +
                                `Location: https://${BaseHttpServer._listenHost}:${this._port}`);
                        }

                        Logger.getLogger().error(
                            'BaseHttpServer::listen: The client call the Server over HTTP protocol. Please use HTTPS, example: https://%s:%d',
                            BaseHttpServer._listenHost,
                            this._port
                        );
                    }
                });
            } else {
                Logger.getLogger().error('BaseHttpServer::listen: Key and Certificate not found for http server!');
            }
        } else {
            this._server = http.createServer(this._express);
        }
    }

    /**
     * _routesUse
     * @param {IDefaultRoute[]} routes
     * @private
     */
    private _routesUse(routes: IDefaultRoute[]): void {
        routes.forEach((route) => {
            this._express?.use(route.getExpressRouter());
        });
    }

    /**
     * _assets
     * @param {string|null} publicDir
     * @private
     */
    private _assets(publicDir: string | null): void {
        if (this._express && publicDir !== null) {
            this._express.use(express.static(publicDir));
        }
    }

    /**
     * _checkKeyFile
     * @param {string} keyFile
     * @protected
     * @return {boolean}
     */
    protected async _checkKeyFile(keyFile: string): Promise<boolean> {
        if (await FileHelper.fileExist(keyFile)) {
            Logger.getLogger().silly('BaseHttpServer::listen: express certs found in path: %s', this._crypt?.sslPath);

            return true;
        }

        return false;
    }

    /**
     * Get Cert and Key
     * @param {BaseHttpServerOptionCrypt} options
     * @protected {BaseHttpCertKey|null}
     */
    protected async _getCertAndKey(options: BaseHttpServerOptionCrypt): Promise<BaseHttpCertKey|null> {
        if (options.key && options.crt) {
            let strKey: string;
            let strCrt: string;

            if (await FileHelper.fileExist(options.key)) {
                strKey = (await fs.readFile(options.key)).toString();
            } else if (PemHelper.isPemStr(options.key)) {
                strKey = options.key;
            } else {
                return null;
            }

            if (await FileHelper.fileExist(options.crt)) {
                strCrt = (await fs.readFile(options.crt)).toString();
            } else if (PemHelper.isPemStr(options.crt)) {
                strCrt = options.crt;
            } else {
                return null;
            }

            return {
                key: strKey,
                crt: strCrt
            };
        }

        return null;
    }

    /**
     * listen
     */
    public async listen(): Promise<void> {
        if (this._server === null) {
            throw new Error('Server isnt init!');
        }

        this._server.listen(this._port, () => {
            const isHttps = this._server instanceof https.Server;
            const protocol = isHttps ? 'https' : 'http';

            Logger.getLogger().info(
                'BaseHttpServer::listen: %s listening on the %s://%s:%d',
                this._realm,
                protocol,
                BaseHttpServer._listenHost,
                this._port
            );
        });
    }

    /**
     * Setup and listen
     */
    public async setupAndListen(): Promise<void> {
        await this.setup();
        await this.listen();
    }

    /**
     * Close the server listen
     */
    public close(): void {
        if (this._server !== null) {
            this._server.close();
            this._server = null;
        }
    }

    /**
     * Return the http server
     * @return {http.Server|null}
     */
    public getServer(): http.Server|null {
        return this._server;
    }

    /**
     * Return the session parser
     */
    public getSessionParser(): express.RequestHandler|null {
        return this._sessionParser;
    }

}