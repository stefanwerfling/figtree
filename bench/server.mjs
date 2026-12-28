/**
 * FigTree benchmark server.
 *
 * Runs a real `HttpServer` (helmet, rate limiter, body/cookie parser, session,
 * optional CSRF, DefaultRoute + VTS) built from `dist/`. Configuration comes
 * from the `BENCH_CFG` env var (JSON). Talks to the runner over the IPC
 * channel:
 *   runner → {cmd: 'reset'}   reset all counters
 *   runner → {cmd: 'stats'}   reply {type: 'stats', ...}
 *   server → {type: 'ready', port}
 *
 * Instrumentation (all in-process, no extra dependencies):
 *   - CPU (process.cpuUsage), heap, event loop utilization
 *   - GC count / pause time (PerformanceObserver 'gc')
 *   - session store calls (get / set / touch / destroy)
 *   - rate-limit store calls (increment / decrement)
 */
import cluster from 'node:cluster';
import path from 'node:path';
import {PerformanceObserver, performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import express from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import helmet from 'helmet';
import {Vts} from 'vts';
import {loadFigtree} from './lib/figtree.mjs';

// BENCH_DIST selects the FigTree build under test (A/B runs); default: this repo's dist/
const {
    ACL,
    DbSessionStore,
    DefaultRoute,
    DefaultRouteCheckUserIsLoginACL,
    HttpServer,
    HttpSessionRepository,
    IPCSharedStore,
    Logger,
    SharedStoreRateLimitStore,
    SharedStoreSessionStore,
    WebSocketEndpoint,
    WebSocketServer
} = await loadFigtree();
const {setupDb, BenchItemRepository} = await import('./lib/db.mjs');

const cfg = JSON.parse(process.env.BENCH_CFG ?? '{}');
const here = path.dirname(fileURLToPath(import.meta.url));

// Keep the logger quiet: winston default level is 'warn'; the bench must not measure console I/O.
Logger.getLogger().level = cfg.logLevel ?? 'error';

process.on('message', (msg) => {
    if (msg?.cmd === 'exit') {
        // clean exit so --cpu-prof writes its profile
        process.exit(0);
    }
});

// ---- counters -------------------------------------------------------------------------------------------------------

const counters = {
    sessGet: 0, sessSet: 0, sessTouch: 0, sessDestroy: 0,
    // real backend operations behind the session store (IPC SharedStore calls / SQL statements)
    backendRead: 0, backendWrite: 0,
    rlIncrement: 0, rlDecrement: 0,
    gcCount: 0, gcMs: 0
};

const gcObs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
        counters.gcCount++;
        counters.gcMs += e.duration;
    }
});

gcObs.observe({entryTypes: ['gc']});

let cpu0 = process.cpuUsage();
let elu0 = performance.eventLoopUtilization();
let t0 = performance.now();
let heapPeak = 0;

setInterval(() => {
    heapPeak = Math.max(heapPeak, process.memoryUsage().heapUsed);
}, 100).unref();

const reset = () => {
    for (const k of Object.keys(counters)) {
        counters[k] = 0;
    }

    cpu0 = process.cpuUsage();
    elu0 = performance.eventLoopUtilization();
    t0 = performance.now();
    heapPeak = process.memoryUsage().heapUsed;
};

const stats = () => {
    const cpu = process.cpuUsage(cpu0);
    const elu = performance.eventLoopUtilization(elu0);
    const wallMs = performance.now() - t0;

    return {
        pid: process.pid,
        wallMs: wallMs,
        cpuUserMs: cpu.user / 1000,
        cpuSystemMs: cpu.system / 1000,
        cpuPct: ((cpu.user + cpu.system) / 1000) / wallMs * 100,
        elu: elu.utilization,
        heapUsedMB: process.memoryUsage().heapUsed / 1048576,
        heapPeakMB: heapPeak / 1048576,
        ...counters
    };
};

/**
 * Count calls on a session store instance without changing its behaviour.
 * @param {import('express-session').Store} store
 */
const countMethods = (obj, methods, counter) => {
    for (const m of methods) {
        const orig = obj[m];

        if (typeof orig === 'function') {
            obj[m] = function(...args) {
                counters[counter]++;
                return orig.apply(this, args);
            };
        }
    }
};

const instrumentSessionStore = (store) => {
    for (const [m, c] of [['get', 'sessGet'], ['set', 'sessSet'], ['touch', 'sessTouch'], ['destroy', 'sessDestroy']]) {
        const orig = store[m];

        if (typeof orig === 'function') {
            store[m] = function(...args) {
                counters[c]++;
                return orig.apply(this, args);
            };
        }
    }

    return store;
};

// ---- schemas --------------------------------------------------------------------------------------------------------

const SchemaOk = Vts.object({statusCode: Vts.string(), msg: Vts.optional(Vts.string())});

const SchemaQuery = Vts.object({
    search: Vts.string(),
    limit: Vts.string(),
    offset: Vts.optional(Vts.string())
});

const SchemaAddress = Vts.object({street: Vts.string(), zip: Vts.string(), city: Vts.string()});

const SchemaBody = Vts.object({
    name: Vts.string(),
    email: Vts.string(),
    age: Vts.number(),
    active: Vts.boolean(),
    tags: Vts.array(Vts.string()),
    address: SchemaAddress,
    items: Vts.array(Vts.object({sku: Vts.string(), qty: Vts.number(), price: Vts.number()}))
});

const SchemaLogin = Vts.object({username: Vts.string(), password: Vts.string()});

const SchemaUser = Vts.object({isLogin: Vts.boolean(), userid: Vts.string(), role: Vts.optional(Vts.string())}, {
    objectSchema: {ignoreAdditionalItems: true}
});

const SchemaSession = Vts.object({id: Vts.string(), user: SchemaUser}, {objectSchema: {ignoreAdditionalItems: true}});

const SchemaListItem = Vts.object({
    id: Vts.number(),
    name: Vts.string(),
    email: Vts.string(),
    active: Vts.boolean(),
    tags: Vts.array(Vts.string())
});

const SchemaList = Vts.object({statusCode: Vts.string(), list: Vts.array(SchemaListItem)});

const SchemaDbList = Vts.object({
    statusCode: Vts.string(),
    list: Vts.array(Vts.object({id: Vts.number(), name: Vts.string(), value: Vts.number()}))
});

const LIST = Array.from({length: 100}, (_, i) => ({
    id: i,
    name: `Item ${i}`,
    email: `user${i}@example.org`,
    active: i % 2 === 0,
    tags: ['a', 'b', 'c']
}));

// ---- routes ---------------------------------------------------------------------------------------------------------

class BenchRoute extends DefaultRoute {

    constructor() {
        super();

        const u = (n) => `/json/v1/bench/${n}`;

        // B1 — simple GET, no login, no request schema
        this._get(u('ping'), false, async() => ({statusCode: 'ok'}), {responseBodySchema: SchemaOk});

        // B2 — GET + query validation
        this._get(u('query'), false, async(_req, _res, data) => ({statusCode: 'ok', msg: data.query?.search}), {
            querySchema: SchemaQuery,
            responseBodySchema: SchemaOk
        });

        // B3 — POST + JSON body validation
        this._post(u('body'), false, async(_req, _res, data) => ({statusCode: 'ok', msg: data.body?.name}), {
            bodySchema: SchemaBody,
            responseBodySchema: SchemaOk
        });

        // B4 — request with an existing (logged-in) session
        this._get(u('me'), true, async(_req, _res, data) => ({statusCode: 'ok', msg: data.session?.user.userid}), {
            sessionSchema: SchemaSession,
            responseBodySchema: SchemaOk
        });

        // B5 — login: creates/updates the session (no password hashing, that would dominate)
        this._post(u('login'), false, async(req, _res, data) => {
            req.session.user = {isLogin: true, userid: data.body.username, role: 'admin'};
            return {statusCode: 'ok'};
        }, {
            bodySchema: SchemaLogin,
            responseBodySchema: SchemaOk
        });

        // B6 — ACL + RequestContext (AsyncLocalStorage) + query validation
        this._get(u('acl'), DefaultRouteCheckUserIsLoginACL, async(_req, _res, data) => ({statusCode: 'ok', msg: data.query?.search}), {
            aclRight: 'bench-read',
            useLocalStorage: true,
            querySchema: SchemaQuery,
            responseBodySchema: SchemaOk
        });

        // B7 — 100-item JSON response with response validation
        this._get(u('list'), false, async() => ({statusCode: 'ok', list: LIST}), {responseBodySchema: SchemaList});

        // B8 — database access (MariaDB via TypeORM)
        this._get(u('db'), false, async() => {
            const rows = await BenchItemRepository.getInstance().findPage(20);
            return {statusCode: 'ok', list: rows.map((r) => ({id: r.id, name: r.name, value: r.value}))};
        }, {responseBodySchema: SchemaDbList});
    }

}

// ---- server ---------------------------------------------------------------------------------------------------------

let ipcStore = null;

class BenchHttpServer extends HttpServer {

    /**
     * Layer ablation (bench only): `cfg.layers` lists the pre-route layers to
     * install, in FigTree's order. Without `cfg.layers` the real HttpServer
     * pipeline runs unchanged.
     */
    _initExpress() {
        if (!cfg.layers) {
            super._initExpress();
            return;
        }

        this._express = express();

        if (cfg.layers.includes('log')) {
            this._express.use((req, _res, next) => {
                Logger.getLogger().silly('BaseHttpServer::request: Url: %s Protocol: %s Method: %s', req.url, req.protocol, req.method);
                next();
            });
        }
    }

    _initExpressUsePre() {
        if (!cfg.layers) {
            super._initExpressUsePre();
            return;
        }

        const l = cfg.layers;

        if (l.includes('body')) {
            this._express.use(bodyParser.urlencoded({extended: true, limit: this._bodyLimit}));
            this._express.use(bodyParser.json({limit: this._bodyLimit}));
        }

        if (l.includes('cookie')) {
            this._express.use(cookieParser());
        }

        if (l.includes('session')) {
            this._express.use(this._sessionParser);
        }

        if (l.includes('helmet')) {
            this._express.use(helmet());
            this._express.use(helmet.contentSecurityPolicy({directives: this._getCspDirectives()}));
        }

        if (l.includes('limiter')) {
            this._limiter = rateLimit({
                windowMs: 15 * 60 * 1000,
                store: this._limiterStore(),
                legacyHeaders: false,
                standardHeaders: 'draft-8',
                skip: async(request) => this._limiterSkip(request),
                limit: async(request) => this._limiterLimit(request),
                handler: async(req, res) => this._limiterHandler(req, res)
            });

            for (const limiterPath of this._limiterPaths()) {
                this._express.use(limiterPath, this._limiter);
            }
        }
    }

    _getSessionStore() {
        switch (cfg.sessionStore ?? 'memory') {
            case 'ipc':
                return instrumentSessionStore(new SharedStoreSessionStore(ipcStore));

            case 'db': {
                const repo = HttpSessionRepository.getInstance();
                countMethods(repo, ['findValid'], 'backendRead');
                countMethods(repo, ['write', 'extend', 'removeBySid'], 'backendWrite');
                return instrumentSessionStore(new DbSessionStore());
            }

            default:
                return instrumentSessionStore(new session.MemoryStore());
        }
    }

    _limiterStore() {
        const store = new SharedStoreRateLimitStore({prefix: 'rl:http:'});
        const inc = store.increment.bind(store);
        const dec = store.decrement.bind(store);

        store.increment = async(key) => {
            counters.rlIncrement++;
            return inc(key);
        };

        store.decrement = async(key) => {
            counters.rlDecrement++;
            return dec(key);
        };

        return store;
    }

    // Anonymous default is 100 req / 15 min — raise it so the bench measures the
    // normal path. The limiter still runs (store increment on every /json/ request).
    async _limiterSkip(request) {
        // the real implementation reads request.session — without the session layer treat as anonymous
        return request.session ? super._limiterSkip(request) : false;
    }

    async _limiterLimit() {
        return 1_000_000_000;
    }

}

class EchoEndpoint extends WebSocketEndpoint {

    getPath() {
        return '/ws/echo';
    }

    getOptions() {
        // sessionSchema → the upgrade runs through the express-session parser (realistic authenticated socket)
        return cfg.wsSession ? {sessionSchema: SchemaSession} : {};
    }

    async onMessage(ctx, body) {
        ctx.ws.send(JSON.stringify(body));
    }

}

/**
 * Reference floors (B0): the same JSON response without FigTree —
 * raw node:http and a bare Express 5 app. Separates framework overhead from FigTree overhead.
 */
const startReference = async(kind) => {
    const payload = JSON.stringify({statusCode: 'ok'});
    let httpServer;

    if (kind === 'node') {
        const http = await import('node:http');
        httpServer = http.createServer((_req, res) => {
            res.writeHead(200, {'content-type': 'application/json; charset=utf-8'});
            res.end(payload);
        });
    } else {
        const {default: express} = await import('express');
        const http = await import('node:http');
        const app = express();
        app.get('/json/v1/bench/ping', (_req, res) => {
            res.status(200).json({statusCode: 'ok'});
        });
        httpServer = http.createServer(app);
    }

    await new Promise((resolve) => {
        httpServer.listen(0, '127.0.0.1', resolve);
    });

    return httpServer;
};

const start = async() => {
    if (cfg.reference) {
        const ref = await startReference(cfg.reference);
        process.on('message', (msg) => {
            if (msg?.cmd === 'reset') {
                reset();
                process.send({type: 'reset-ok'});
            } else if (msg?.cmd === 'stats') {
                process.send({type: 'stats', stats: stats()});
            }
        });
        process.send?.({type: 'ready', port: ref.address().port, pid: process.pid});
        return;
    }

    if (cfg.sessionStore === 'ipc') {
        ipcStore = new IPCSharedStore();
        await ipcStore.init();
        // session keys only: the rate limiter uses increment(), not get/set
        countMethods(ipcStore, ['get'], 'backendRead');
        countMethods(ipcStore, ['set', 'delete'], 'backendWrite');
    }

    if (cfg.db) {
        await setupDb(cfg.db);
    }

    ACL.getInstance().addController({
        checkAccess: async(role, right) => role === 'admin' && right === 'bench-read'
    });

    const server = new BenchHttpServer({
        realm: 'bench',
        port: cfg.port ?? 0,
        session: {
            secret: 'bench-secret',
            cookie_name: 'ftbench.sid',
            cookie_path: '/',
            ssl_path: '',
            max_age: 60 * 60 * 1000,
            secure: false,
            ...(cfg.saveUninitialized === undefined ? {} : {save_uninitialized: cfg.saveUninitialized})
        },
        csrf: cfg.csrf ? {cookie: false} : undefined,
        publicDir: cfg.publicDir ? path.resolve(here, cfg.publicDir) : undefined,
        publicDirBeforeSession: cfg.publicDirBeforeSession ?? false,
        routes: [new BenchRoute()]
    });

    await server.setup();

    if (cfg.ws) {
        const wss = new WebSocketServer(server, {heartbeatMs: 0});
        wss.addEndpoint(new EchoEndpoint());
        wss.start();
    }

    const httpServer = server.getServer();

    await new Promise((resolve) => {
        httpServer.listen(cfg.port ?? 0, '127.0.0.1', resolve);
    });

    const port = httpServer.address().port;

    process.on('message', (msg) => {
        if (msg?.cmd === 'reset') {
            reset();
            process.send({type: 'reset-ok'});
        } else if (msg?.cmd === 'stats') {
            process.send({type: 'stats', stats: stats()});
        }
    });

    process.send?.({type: 'ready', port: port, pid: process.pid});
};

if (cfg.workers && cluster.isPrimary) {
    // B12 — cluster: the primary owns the IPC SharedStore, workers share sessions + rate-limit counters through it.
    const primaryStore = new IPCSharedStore();
    await primaryStore.init();

    const workers = [];
    const pending = new Map();
    let ready = 0;

    for (let i = 0; i < cfg.workers; i++) {
        const w = cluster.fork({BENCH_CFG: JSON.stringify({...cfg, workers: 0, port: cfg.port})});
        workers.push(w);

        w.on('message', (msg) => {
            if (msg?.type === 'ready') {
                ready++;

                if (ready === cfg.workers) {
                    process.send?.({type: 'ready', port: msg.port, pid: process.pid});
                }
            } else if (msg?.type === 'stats' || msg?.type === 'reset-ok') {
                pending.get(w.id)?.(msg);
            }
        });
    }

    const ask = (cmd) => Promise.all(workers.map((w) => new Promise((resolve) => {
        pending.set(w.id, resolve);
        w.send({cmd: cmd});
    })));

    const cpuPrimary = {c0: process.cpuUsage(), t0: performance.now()};

    process.on('message', async(msg) => {
        if (msg?.cmd === 'reset') {
            await ask('reset');
            cpuPrimary.c0 = process.cpuUsage();
            cpuPrimary.t0 = performance.now();
            process.send({type: 'reset-ok'});
        } else if (msg?.cmd === 'stats') {
            const replies = await ask('stats');
            const c = process.cpuUsage(cpuPrimary.c0);
            const wall = performance.now() - cpuPrimary.t0;

            process.send({
                type: 'stats',
                stats: {
                    workers: replies.map((r) => r.stats),
                    primaryCpuPct: ((c.user + c.system) / 1000) / wall * 100
                }
            });
        }
    });
} else {
    await start();
}
