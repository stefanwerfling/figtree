import { randomBytes } from 'node:crypto';
import { SchemaConfigHttpServer, ServiceImportance, ServiceStatus } from 'figtree-schemas';
import { Config } from '../../Config/Config.js';
import { Logger } from '../../Logger/Logger.js';
import { HttpServer } from '../../Server/HttpServer/HttpServer.js';
import { WebSocketServer } from '../../Server/HttpServer/WebSocket/WebSocketServer.js';
import { ServiceAbstract } from '../../Service/ServiceAbstract.js';
import { ServiceError } from '../../Service/ServiceError.js';
import { StringHelper } from '../../Utils/StringHelper.js';
export class HttpService extends ServiceAbstract {
    static NAME = 'httpserver';
    _importance = ServiceImportance.Important;
    _loader;
    _wsOptions;
    _server = null;
    _wsServer = null;
    constructor(loader, serviceName, serviceDependencies, wsOptions) {
        super(serviceName ?? HttpService.NAME, serviceDependencies);
        this._loader = loader;
        this._wsOptions = wsOptions;
    }
    getServer() {
        return this._server;
    }
    getWebSocketServer() {
        return this._wsServer;
    }
    _createServer(options) {
        return new HttpServer(options);
    }
    async start() {
        this._inProcess = true;
        this._status = ServiceStatus.Progress;
        try {
            const tConfig = Config.getInstance().get();
            if (tConfig === null) {
                throw new ServiceError(this.constructor.name, 'Config is null. Check your config file exists!');
            }
            if (tConfig.httpserver && !SchemaConfigHttpServer.validate(tConfig.httpserver, [])) {
                throw new ServiceError(this.constructor.name, 'Configuration is invalid. Check your config file format and values.');
            }
            let aport = 3000;
            let public_dir = '';
            let ssl_path = '';
            let session_secret = randomBytes(32).toString('hex');
            let session_cookie_path = '/';
            let session_cookie_max_age = 6000000;
            let session_cookie_name;
            if (tConfig.httpserver) {
                if (tConfig.httpserver.port) {
                    aport = tConfig.httpserver.port;
                }
                if (tConfig.httpserver.publicdir) {
                    public_dir = tConfig.httpserver.publicdir;
                }
                if (tConfig.httpserver.session) {
                    if (tConfig.httpserver.session.secret) {
                        session_secret = tConfig.httpserver.session.secret;
                    }
                    if (tConfig.httpserver.session.cookie_path) {
                        session_cookie_path = tConfig.httpserver.session.cookie_path;
                    }
                    if (tConfig.httpserver.session.cookie_max_age) {
                        session_cookie_max_age = tConfig.httpserver.session.cookie_max_age;
                    }
                    if (tConfig.httpserver.session.cookie_name) {
                        session_cookie_name = tConfig.httpserver.session.cookie_name;
                    }
                }
                if (tConfig.httpserver.sslpath) {
                    ssl_path = tConfig.httpserver.sslpath;
                }
            }
            let proxy;
            if (tConfig.httpserver.proxy) {
                proxy = {
                    trust: tConfig.httpserver.proxy.trust
                };
            }
            let csrf;
            if (tConfig.httpserver.csrf) {
                csrf = {
                    cookie: tConfig.httpserver.csrf.cookie
                };
            }
            const serverOptions = {
                realm: Config.getInstance().getAppTitle(),
                port: aport,
                session: {
                    secret: session_secret,
                    cookie_path: session_cookie_path,
                    cookie_name: session_cookie_name,
                    ssl_path: ssl_path,
                    max_age: session_cookie_max_age
                },
                routes: await this._loader.loadRoutes(),
                publicDir: public_dir,
                crypt: {
                    sslPath: ssl_path,
                    key: 'server.pem',
                    crt: 'server.crt'
                },
                proxy: proxy,
                csrf: csrf
            };
            this._server = this._createServer(serverOptions);
            await this._server.setupAndListen();
            if (this._wsOptions) {
                this._wsServer = new WebSocketServer(this._server, this._wsOptions.server);
                const endpoints = await this._wsOptions.loader.loadEndpoints();
                for (const endpoint of endpoints) {
                    this._wsServer.addEndpoint(endpoint);
                }
                this._wsServer.start();
            }
        }
        catch (error) {
            this._status = ServiceStatus.Error;
            this._inProcess = false;
            this._statusMsg = StringHelper.sprintf('HttpService::start: Error while create the HTTPServer: %e', error);
            Logger.getLogger().error(this._statusMsg);
            throw error;
        }
        this._statusMsg = '';
        this._status = ServiceStatus.Success;
        this._inProcess = false;
    }
    async stop() {
        try {
            if (this._wsServer) {
                await this._wsServer.stop();
                this._wsServer = null;
            }
            if (this._server) {
                this._server.close();
            }
        }
        catch (error) {
            this._status = ServiceStatus.Error;
            this._statusMsg = StringHelper.sprintf('HttpService::stop: Error stopping the HTTPServer: %e', error);
            Logger.getLogger().error(this._statusMsg);
        }
        finally {
            this._status = ServiceStatus.None;
            this._inProcess = false;
        }
    }
}
//# sourceMappingURL=HttpService.js.map