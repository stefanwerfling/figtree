import {ViteDevServer} from 'vite';
import {FileHelper} from '../../Utils/FileHelper.js';
import {BaseHttpServerOptions} from './BaseHttpServer.js';
import {HttpServer} from './HttpServer.js';
import { fileURLToPath } from 'url';
import path from 'path';

/**
 * Vite http server options
 */
export type ViteHttpServerOptions = BaseHttpServerOptions & {
    vitePublicDir?: string;
    viteIndexFile?: string;
};

/**
 * Vite http server
 */
export class ViteHttpServer extends HttpServer {

    /**
     * vite public dir
     * @protected
     */
    protected _vitePublicDir: string;

    /**
     * vite index file
     * @protected
     */
    protected _viteIndexFile: string;

    /**
     * vite
     * @private
     */
    private _vite?: ViteDevServer;

    public constructor(serverInit: ViteHttpServerOptions) {
        super(serverInit);

        this._vitePublicDir = serverInit.vitePublicDir ?? path.dirname(fileURLToPath(import.meta.url));
        this._viteIndexFile = serverInit.viteIndexFile ?? 'index.html';
    }

    /**
     * init vite
     * @protected
     */
    protected async _initVite(): Promise<void> {
        if (this._server === null) {
            throw new Error('Server isnt init!');
        }

        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        const { createServer } = await import('vite');

        // appType 'custom': Vite serves modules/assets/HMR only. With 'spa' Vite
        // adds its own HTML fallback and a final 404 handler, so no request ever
        // reached the FigTree routes. The SPA fallback is _initExpressUseVite().
        this._vite = await createServer({
            root: this._vitePublicDir,
            server: {
                middlewareMode: true,
                // HMR WebSocket on the app's own HTTP server (`hmr.server` is deprecated since Vite 8)
                ws: {
                    server: this._server
                }
            },
            appType: 'custom'
        });

        this._express.use(this._vite.middlewares);
    }

    /**
     * init express use vite
     * @protected
     */
    protected _initExpressUseVite(): void {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }

        if (this._vite === undefined) {
            throw new Error('Vite isnt init!');
        }

        const vite = this._vite;
        const indexFile = path.join(this._vitePublicDir, this._viteIndexFile);

        // SPA fallback: registered after the routes and publicDir, so it only
        // answers what nothing else handled — and only page navigations.
        this._express.use(async(req, res, next) => {
            if ((req.method !== 'GET' && req.method !== 'HEAD') || !ViteHttpServer._acceptsHtml(req.headers.accept)) {
                next();
                return;
            }

            try {
                const html = await vite.transformIndexHtml(req.originalUrl, await FileHelper.fileRead(indexFile));
                res.status(200).set('Content-Type', 'text/html').end(html);
            } catch (e) {
                vite.ssrFixStacktrace(e as Error);
                next(e);
            }
        });
    }

    /**
     * Does the Accept header allow an HTML answer (same rule as Vite's own HTML fallback)?
     * @param {string|undefined} accept
     * @return {boolean}
     * @protected
     */
    protected static _acceptsHtml(accept: string | undefined): boolean {
        return accept === undefined || accept.includes('text/html') || accept.includes('*/*');
    }

    /**
     * Stop the Vite dev server (file watcher, HMR). Call it on shutdown
     * together with `close()`.
     */
    public async stopVite(): Promise<void> {
        if (this._vite) {
            const vite = this._vite;
            this._vite = undefined;
            await vite.close();
        }
    }

    /**
     * setup
     * @protected
     */
    public override async setup(): Promise<void> {
        this._initExpress();

        // -------------------------------------------------------------------------------------------------------------

        await this._initServer();

        // -------------------------------------------------------------------------------------------------------------
        await this._initVite();

        this._initSession();
        this._initExpressUsePre();
        await this._initExpressUsePlugins();
        this._initExpressUseMain();
        this._initExpressUseVite();
        this._initExpressUseAfter();
    }

}