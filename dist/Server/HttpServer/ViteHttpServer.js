import { FileHelper } from '../../Utils/FileHelper.js';
import { HttpServer } from './HttpServer.js';
import { fileURLToPath } from 'url';
import path from 'path';
export class ViteHttpServer extends HttpServer {
    _vitePublicDir;
    _viteIndexFile;
    _vite;
    constructor(serverInit) {
        super(serverInit);
        this._vitePublicDir = serverInit.vitePublicDir ?? path.dirname(fileURLToPath(import.meta.url));
        this._viteIndexFile = serverInit.viteIndexFile ?? 'index.html';
    }
    async _initVite() {
        if (this._server === null) {
            throw new Error('Server isnt init!');
        }
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        const { createServer } = await import('vite');
        this._vite = await createServer({
            root: this._vitePublicDir,
            server: {
                middlewareMode: true,
                hmr: {
                    server: this._server
                }
            },
            appType: 'custom'
        });
        this._express.use(this._vite.middlewares);
    }
    _initExpressUseVite() {
        if (this._express === undefined) {
            throw new Error('Express isnt init!');
        }
        if (this._vite === undefined) {
            throw new Error('Vite isnt init!');
        }
        const vite = this._vite;
        const indexFile = path.join(this._vitePublicDir, this._viteIndexFile);
        this._express.use(async (req, res, next) => {
            if ((req.method !== 'GET' && req.method !== 'HEAD') || !ViteHttpServer._acceptsHtml(req.headers.accept)) {
                next();
                return;
            }
            try {
                const html = await vite.transformIndexHtml(req.originalUrl, await FileHelper.fileRead(indexFile));
                res.status(200).set('Content-Type', 'text/html').end(html);
            }
            catch (e) {
                vite.ssrFixStacktrace(e);
                next(e);
            }
        });
    }
    static _acceptsHtml(accept) {
        return accept === undefined || accept.includes('text/html') || accept.includes('*/*');
    }
    async stopVite() {
        if (this._vite) {
            const vite = this._vite;
            this._vite = undefined;
            await vite.close();
        }
    }
    async setup() {
        this._initExpress();
        await this._initServer();
        await this._initVite();
        this._initSession();
        this._initExpressUsePre();
        await this._initExpressUsePlugins();
        this._initExpressUseMain();
        this._initExpressUseVite();
        this._initExpressUseAfter();
    }
}
//# sourceMappingURL=ViteHttpServer.js.map