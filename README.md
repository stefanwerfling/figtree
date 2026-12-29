[![Discord](https://img.shields.io/discord/1347133593578766369.svg?label=Discord&logo=discord&color=5865F2&logoColor=white)](https://discord.gg/52PQ2mbWQD) [![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/stefanwerfling/figtree)

# FigTree - Server Core/Backend Framework

<p align="center">
<img src="/doc/images/logo.png" width="300px" style="border-radius: 15px;transition: transform .2s;object-fit: cover;">
<br><br>
FigTree is a Node.js backend framework for rapid development of server applications. It provides an integrated foundation with HTTP server, database support, plugin architecture, schema validation, and service lifecycle management.
</p>

---

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Services](#services)
- [HTTP Server & Routes](#http-server--routes)
- [Database](#database)
- [Plugin System](#plugin-system)
- [Cluster Support](#cluster-support)
- [CLI Tool](#cli-tool)
- [Features](#features)
- [Used By](#used-by)

---

## Installation

```bash
npm install git+https://github.com/stefanwerfling/figtree.git
```

Install peer dependencies for the features you use:

```bash
# Core (always required)
npm install express express-rate-limit express-session helmet cookie-parser async-exit-hook winston winston-daily-rotate-file ets vts

# MariaDB
npm install typeorm mysql2

# Redis
npm install redis

# InfluxDB
npm install @influxdata/influxdb-client

# ChromaDB
npm install chromadb

# Vite integration
npm install vite

# Plugins / Crypto
npm install node-forge node-schedule rbac-simple
```

**TypeScript types:**

```bash
npm install --save-dev \
  @types/express \
  @types/express-session \
  @types/async-exit-hook \
  @types/cookie-parser \
  @types/node \
  @types/uuid \
  git+https://github.com/stefanwerfling/node-forge-types.git
```

---

## Quick Start

### 1. Define your config schema and type

```typescript
import { ConfigBackend, ConfigBackendOptions } from 'figtree';
import { SchemaConfigBackendOptions } from 'figtree-schemas';

// Use the built-in ConfigBackendOptions or extend it
type MyConfig = ConfigBackendOptions;
```

### 2. Define CLI arguments

```typescript
import { DefaultArgs } from 'figtree-schemas';

type MyArgs = DefaultArgs;
```

### 3. Create your backend

```typescript
import { BackendApp } from 'figtree';
import { HttpService } from 'figtree';

export class MyBackend extends BackendApp<MyArgs, MyConfig> {

    protected override _getConfigInstance() {
        return new ConfigBackend<MyConfig>(SchemaConfigBackendOptions);
    }

    protected override async _initServices(): Promise<void> {
        this._serviceManager.add(new HttpService());
    }
}
```

### 4. Start

```typescript
const backend = new MyBackend();
await backend.start();
```

### 5. Config file (`config.json`)

```json
{
    "server": {
        "port": 3000
    },
    "logging": {
        "dirname": "./logs"
    }
}
```

A full working example is available in [`src/Example/`](src/Example/).

---

## Configuration

FigTree loads configuration from a JSON file (default: `config.json`) and validates it against a VTS schema. The config path is read from the `--config` CLI argument or falls back to `config.json` in the working directory.

```typescript
const backend = new MyBackend();
await backend.start();
```

**Environment variables** can be loaded from a `.env` file by passing `--envargs 1` on the command line. `ConfigBackend` maps env variables to config fields — override `_loadEnv()` to implement your own mapping.

---

## Services

Services are the building blocks of a FigTree application. Each service has a lifecycle: `init → start → stop`.

### Built-in services

| Service | Description |
|---|---|
| `HttpService` | Starts the HTTP/HTTPS server |
| `MariaDBService` | Connects to MariaDB via TypeORM |
| `RedisDBService` | Connects to Redis |
| `InfluxDBService` | Connects to InfluxDB |
| `ChromaDBService` | Connects to ChromaDB |
| `PluginService` | Loads and manages plugins |

### Registering services

```typescript
protected override async _initServices(): Promise<void> {
    this._serviceManager.add(new MariaDBService());
    this._serviceManager.add(new HttpService(['mariadb'])); // depends on mariadb
}
```

Services with dependencies are started in the correct order automatically.

### Custom service

```typescript
import { ServiceAbstract, ServiceStatus } from 'figtree';

export class MyService extends ServiceAbstract {
    public static NAME = 'myservice';

    public constructor() {
        super(MyService.NAME);
    }

    public override async start(): Promise<void> {
        this._status = ServiceStatus.Progress;
        // your init logic
        this._status = ServiceStatus.Success;
    }

    public override async stop(): Promise<void> {
        // your cleanup logic
        this._status = ServiceStatus.None;
    }
}
```

### Scheduled jobs

```typescript
import { ServiceJobAbstract } from 'figtree';

export class MyJob extends ServiceJobAbstract {
    public static NAME = 'myjob';

    public constructor() {
        super(MyJob.NAME, '*/5 * * * *'); // every 5 minutes (cron syntax)
    }

    protected override async _execute(): Promise<void> {
        // runs on schedule
    }
}
```

---

## HTTP Server & Routes

### Defining a route

```typescript
import { DefaultRoute } from 'figtree';
import { Router } from 'express';

export class MyRoute extends DefaultRoute {

    public getExpressRouter(): Router {
        this._get(
            this._getUrl('v1', 'example', 'hello'),
            false, // no login required
            async (_req, _res, _data) => {
                return { statusCode: 200, msg: 'Hello World' };
            },
            {
                description: 'Hello World endpoint',
                responseBodySchema: SchemaMyResponse
            }
        );

        return super.getExpressRouter();
    }
}
```

### Route options

| Field | Description |
|---|---|
| `bodySchema` | Validate request body |
| `querySchema` | Validate query parameters |
| `pathSchema` | Validate path parameters |
| `headerSchema` | Validate request headers |
| `cookieSchema` | Validate cookies |
| `sessionSchema` | Validate and initialize session |
| `responseBodySchema` | Validate response body (also generates Swagger docs) |
| `parser` | Middleware(s) — `RequestHandler \| RequestHandler[]` |
| `aclRight` | Required ACL right for this route |
| `useLocalStorage` | Enable `AsyncLocalStorage` request context |

### Compiled schema validation

Route and WebSocket schemas are validated through `VtsSchemaCompiler` (on top of vts `SchemaCompiler`, see the vts `doc/compiler.md`): on first use a schema is compiled into closures (2–6× faster for valid data, measured on typical bodies and lists). Results and error lists are the same as vts — for invalid data vts validates again and collects the errors, unknown schema classes always use their own `validate()`.

The compiler assumes the schema structure does not change at runtime and **freezes** every schema object it compiled (plus its item map / `or()` list): changing it afterwards throws a `TypeError` instead of silently validating against the old structure. Options (`strict`, `ignoreAdditionalItems`, string `test`) and enum objects are not frozen and are read on every call; `extend()` creates new objects, so extending at import time keeps working.

Large arrays can opt in per schema to a faster index loop where the schema is defined:

```typescript
export const SchemaUserList = VtsSchemaCompiler.prepare(Vts.object({
    statusCode: Vts.string(),
    list: Vts.array(SchemaUser)
}), {arrays: 'index'});
```

With vtseditor, tick **Compiled** in the schema dialog: the generator writes `SchemaCompiler.prepare(<schema>, {arrays: 'index'})` for you. Since the compiler cache lives in vts, a schema prepared that way keeps its mode in the routes.

`arrays: 'exact'` (default) walks all own keys like vts; `'index'` (≈2× faster on large arrays) checks indices only, so own non-index properties of an array (`arr.extra = 1`) are not validated — `JSON.parse` and the query parsers never create them, and `JSON.stringify` does not send them. A product that changes schemas at runtime calls `VtsSchemaCompiler.setEnabled(false)` at start.

### Protecting against brute force

```typescript
import { createBruteForceProtection } from 'figtree';

this._post(
    this._getUrl('v1', 'auth', 'login'),
    false,
    loginHandler,
    {
        parser: createBruteForceProtection({ name: 'login', limit: 10, windowMs: 15 * 60 * 1000 }),
        bodySchema: SchemaLoginRequest,
        responseBodySchema: SchemaDefaultReturn,
        sessionSchema: SchemaSessionData
    }
);
```

| Option | Description |
|---|---|
| `limit` | Max requests per window (default `10`) |
| `windowMs` | Window length (default 15 min) |
| `skipSuccessfulRequests` / `skipFailedRequests` | Count only failed / only successful attempts |
| `message` | Body `msg` of the 429 response |
| `name` | Stable guard name → counter prefix `rl:bf:<name>:`. **Set it in a cluster**; without it guards are numbered in creation order |
| `store` | Custom express-rate-limit store (default: `SharedStoreRateLimitStore`) |

In a cluster (see [Sessions & rate limits in a cluster](#sessions--rate-limits-in-a-cluster)) attempts are counted cluster-wide, so switching workers or hosts does not bypass the limit. Without a cluster the counters stay in memory, as before.

### Global route middleware

```typescript
export class MyRoute extends DefaultRoute {
    public constructor() {
        super();
        this._defaultParser = createBruteForceProtection({ limit: 20 });
    }
}
```

### Registering routes

Subclass `HttpRouteLoader` and override `loadRoutes()`, then pass the class to `HttpService`:

```typescript
import { HttpRouteLoader, IDefaultRoute } from 'figtree';

export class MyRouteLoader extends HttpRouteLoader {
    public static override async loadRoutes(): Promise<IDefaultRoute[]> {
        return [new MyRoute()];
    }
}
```

### Swagger UI

Swagger UI is automatically generated from your route schemas. It is available at `/swagger` when `SwaggerUIRoute` is registered.

### Customizing the CSP policy

Override `_getCspDirectives()` in your `HttpServer` subclass:

```typescript
import { HttpServer } from 'figtree';

export class MyHttpServer extends HttpServer {
    protected override _getCspDirectives(): Record<string, string[]> {
        return {
            ...super._getCspDirectives(),
            fontSrc: ["'self'", 'https://fonts.gstatic.com'],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.example.com']
        };
    }
}
```

### Persistent session store

When a cluster SharedStore is set up, sessions are stored there automatically via `SharedStoreSessionStore` — see [Sessions & rate limits in a cluster](#sessions--rate-limits-in-a-cluster). Otherwise the default is express-session's `MemoryStore`.

Override `_getSessionStore()` in your `HttpServer` subclass to use any other store:

```typescript
import { SharedStoreSessionStore, RedisSharedStore } from 'figtree';

protected override _getSessionStore(): Store {
    // e.g. a dedicated Redis namespace for sessions, even without a cluster
    return new SharedStoreSessionStore(new RedisSharedStore(RedisClient.getInstance(), 'sessions'));
}
```

The store passed to `RedisSharedStore` must be connected before the first request (`await store.init()`).

**CSRF:** `httpserver.csrf: {cookie: true}` keeps the secret in an httpOnly cookie (`_csrf`), `{cookie: false}` in the session (needs a store that keeps anonymous sessions — not `DbSessionStore`). GET / HEAD / OPTIONS pass and hand out a token in the readable cookie `XSRF-TOKEN` (also `req.csrfToken()`); every other method must send it back in `X-CSRF-Token` / `X-XSRF-Token` (axios and Angular do this automatically) or the body field `_csrf`, otherwise `403 {statusCode: "403", msg: "Invalid CSRF token"}`.

**Sessions in MariaDB:** `DbSessionStore` keeps only logged-in sessions (`session.user.isLogin`) in the table `http_session` — logins survive a restart and are shared by all workers and hosts without a SharedStore. Add the entity `HttpSession` and the migration `CreateTableHttpSession0000000000002` (`CREATE TABLE IF NOT EXISTS`) to your `DBLoader`, return `new DbSessionStore()` from `_getSessionStore()`, and end the sessions of a locked user with `HttpSessionRepository.getInstance().removeByUser(unid)`. Expired rows are swept hourly.

The rate limiter of `HttpServer` (mounted on `_limiterPaths()`, default `/json/`) uses `_limiterStore()` — override it to plug in another express-rate-limit store.

### Reverse proxy

FigTree is designed to run behind a reverse proxy in production. For local development, a temporary self-signed certificate is generated automatically when no cert/key is configured. Use [FlyingFish](https://github.com/stefanwerfling/flyingfish), Nginx, or similar in production.

---

## Database

### MariaDB

Extend `DBRepository` or `DBRepositoryUnid` for your entities:

```typescript
import { DBRepository, DBBaseEntityId } from 'figtree';
import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

@Entity()
export class UserEntity extends DBBaseEntityId {
    @Column()
    public name!: string;
}

export class UserRepository extends DBRepository<UserEntity> {
    public constructor() {
        super(UserEntity);
    }
}
```

**Available transformers** for TypeORM columns: `BoolTransformer`, `IntTransformer`, `DecimalTransformer`, `EncryptionTransformer`, `ZeroPaddingTransformer`.

**Batched inserts** for high-volume rows such as access logs: `DBBatchInserter` collects rows and `DBBatchWriteService` writes them every second (and on shutdown) with multi-row INSERTs, 500 rows per statement.

```typescript
import { DBBatchInserter, DBBatchWriteService } from 'figtree';

export const ACCESS_LOG = new DBBatchInserter<AccessLog>('access_log', async() => AccessLogRepository.getInstance().getRepository());

this._serviceManager.add(new DBBatchWriteService());   // in _initServices()
ACCESS_LOG.add(row);                                    // per request, no await
```

**Caching** loaded rows: `TtlCache<K, V>(ttlMs, maxEntries)` — `get(key, load)`, `clear()` (a load that started before `clear()` is not stored).

### Redis

```typescript
import { RedisClient } from 'figtree';

const client = RedisClient.getInstance();
await client.set('key', { foo: 'bar' });
const value = await client.get<{ foo: string }>('key');
```

### InfluxDB

```typescript
import { InfluxDbHelper } from 'figtree';

const point = new Point('temperature').floatField('value', 23.5);
InfluxDbHelper.addPoint(point);
```

---

## Plugin System

### Creating a plugin

```typescript
import { APlugin } from 'figtree';

export default class MyPlugin extends APlugin {
    public override async onEnable(): Promise<void> {
        // plugin loaded
    }
}
```

Each plugin requires a `plugin.json` definition file:

```json
{
    "name": "my-plugin",
    "version": "1.0.0",
    "main": "dist/index.js"
}
```

### Generating a plugin hash

Run in your plugin project directory after building:

```bash
npx figtree -create-plugin-hash
```

This generates a Merkle hash of all files in `dist/`. The hash is used by `PluginManager` to verify plugin integrity at load time.

---

## Cluster Support

FigTree supports multi-process clustering via `BackendCluster`. Workers share state via `IPCSharedStore` (single host) or `RedisSharedStore` (distributed).

The simplest entry point reads `config.json` and decides between cluster mode and single-process mode automatically:

```typescript
import { bootstrap } from 'figtree';
import { MyBackend } from './MyBackend.js';

await (await bootstrap(() => new MyBackend())).start();
```

`config.json`:
```jsonc
{
    "cluster": {
        "enabled": true,
        "roles": { "http": 4, "cron": 1 },
        "sharedStore": { "type": "redis", "namespace": "myapp" }
    }
}
```

Or instantiate `BackendCluster` directly without config:

```typescript
import { BackendCluster } from 'figtree';

const cluster = new BackendCluster({
    appFactory: () => new MyBackend(),
    workers: 4,                             // optional, defaults to os.cpus().length (ignored when `roles` is set)
    shutdownTimeoutMs: 15_000,              // optional, default 15s
    shutdownSignals: ['SIGTERM', 'SIGINT'], // optional
    respawn: {                              // optional
        backoffMs: [0, 1000, 5000, 15_000, 30_000],
        maxPerWindow: 5,
        windowMs: 60_000
    },
    roles: {                                // optional — see "Worker roles" below
        http: 4,
        cron: 1
    }
});
await cluster.start();
```

### Worker roles

Workers can be assigned logical roles, propagated via the `WORKER_ROLE` env variable. Services can then be filtered by role at registration time:

```typescript
protected override async _initServices(): Promise<void> {
    // runs on every worker (no role filter)
    this._serviceManager.add(new MariaDBService());
    this._serviceManager.add(new RedisDBService());

    // runs only on http workers
    this._serviceManager.add(new HttpService(), ['http']);

    // runs only on cron workers — and each tick exactly once cluster-wide (see "Cron jobs in a cluster")
    this._serviceManager.add(new MyReportJob(), ['cron']);
}
```

In single-process mode (no `BackendCluster`), the role filter is inactive — every service runs. Inside a role-based cluster, services are only registered on workers whose role matches.

Helpers:

```typescript
BackendCluster.getWorkerRole();   // 'http' | 'cron' | 'default'
BackendCluster.getWorkerId();     // '<hostname>:<pid>'
```

### Cluster-wide visibility

Any class can publish its state cluster-wide via `ClusterRegistry`. Implement `ClusterPublishable` (two methods: `getNamespace()`, `serialize()`), register the instance with the registry, and the merged view is queryable on every worker — including across hosts when `RedisSharedStore` points to a shared Redis.

```typescript
import { ClusterRegistry, RedisSharedStore } from 'figtree';

protected override async _initServices(): Promise<void> {
    const store = new RedisSharedStore(redisClient, 'myapp');
    await store.init();

    ClusterRegistry.initialize(store);   // BackendApp auto-wires the rest

    this._serviceManager.add(new HttpService(), ['http']);
    this._serviceManager.add(new MyCronJob(), ['cron']);
}
```

`ServiceManager` already implements `ClusterPublishable` — `BackendApp` registers it automatically when a `ClusterRegistry` singleton exists. The HTTP endpoint `GET /v1/service/status/cluster` (provided by `ServiceRoute`) aggregates `ServiceInfoEntry` lists across all workers and all hosts.

### Leader election

For tasks where one worker must *permanently own* something cluster-wide (stream consumer, migration runner, external connection) regardless of how many hosts are running, use `ClusterLeader`. Cron jobs do not need it — they are coordinated per run (see [Cron jobs in a cluster](#cron-jobs-in-a-cluster)).

```typescript
import { ClusterLeader } from 'figtree';

const leader = new ClusterLeader(store, { name: 'cron-master' });

leader.onLeaderElected(() => startCronJobs());
leader.onLeaderLost(() => stopCronJobs());

await leader.start();
```

Backed by an atomic distributed lease (Redis `SET NX PX` + tiny Lua scripts for compare-and-set, IPC for single-host). At-most-one leader cluster-wide; failover on the order of the lease TTL.

For the full picture (architecture diagram, custom publishables, Pub/Sub, leases) see [`doc/cluster.md`](doc/cluster.md).

### Cron jobs in a cluster

As soon as a cluster SharedStore exists, `BackendApp` sets up a `ClusterJobCoordinator` on it, and every `ServiceJobAbstract` becomes **cluster-exclusive**: each run holds the lease `cron:lock:<job name>`, so

- a tick fired on several cron workers / hosts executes **exactly once**,
- a run never overlaps with the next tick (a tick that finds the lock taken is skipped — `getSkipCount()`),
- a host that dies mid-run loses the lock after its TTL and the next tick runs elsewhere (the interrupted run is not retried).

```typescript
export class ReportJob extends ServiceJobAbstract {
    protected override _cron = '*/5 * * * *';

    // defaults — only override when needed:
    protected override _clusterExclusive = true;        // false → runs on every worker (e.g. local cache sweep)
    protected override _clusterLockTtlMs = 60_000;      // renewed every ttl/3 while running → long runs are fine
    protected override _clusterLockMinHoldMs = 5_000;   // lock held at least this long → absorbs clock skew

    protected override async _execute(): Promise<void> { /* ... */ }
}
```

- **IPC** store → exclusive per host. **Redis** store → exclusive across all hosts. The coordinator logs the scope at startup.
- The local clock is compared with Redis `TIME` at startup and every 10 min; a drift > 2 s is logged as a warning (sync the hosts via NTP or raise the min-hold time).
- If the store is unreachable, the tick is **skipped** — a missed run is preferred over a double run.
- **Status**: `GET /v1/service/jobs/cluster` (`ServiceRoute`) lists every job with the workers that have it (counters per worker), the shared state (`runningOn`, `lastRunBy`, `lastResult`, `lastError`, duration), whether it is locked, and `stale` if the holder died mid-run.
- **Invoke**: `POST /v1/service/invoke` runs a job **once cluster-wide** on whichever worker has it — also when the request lands on an http worker that does not have the job. Answers `started on <worker>`, or an error if it is already running (`already running on <worker>`) or no worker has it.
- Without a cluster everything runs as before.

### Sessions & rate limits in a cluster

As soon as a cluster SharedStore exists (`setupClusterRegistryFromConfig()` or `ClusterRegistry.initialize(store)`), the HTTP layer uses it automatically — no extra configuration:

| What | Store | Key prefix |
|---|---|---|
| Sessions | `SharedStoreSessionStore` | `sess:` |
| `HttpServer` rate limiter | `SharedStoreRateLimitStore` | `rl:http:` |
| `createBruteForceProtection()` | `SharedStoreRateLimitStore` | `rl:bf:<name>:` |

- `sharedStore.type: "ipc"` → shared by all workers on **one** host.
- `sharedStore.type: "redis"` → shared across **all hosts**. No sticky sessions needed at the reverse proxy, and limits are enforced cluster-wide instead of per worker.

Order matters for sessions: set up the cluster store **before** adding the `HttpService`:

```typescript
protected override async _initServices(): Promise<void> {
    await setupClusterRegistryFromConfig();                        // 1. shared store
    this._serviceManager.add(new HttpService(MyRouteLoader), ['http']); // 2. http
}
```

If `cluster.enabled` is `true` but no store is set up when the HTTP server starts, a warning is logged and sessions fall back to `MemoryStore`. Rate limiters resolve the store per request, so they switch over even when created earlier.

Counting uses the atomic `SharedStore.increment()` / `decrement()` (Redis: Lua `INCR` + `PEXPIRE`; IPC: serialized in the master), so concurrent hits are never lost. With a cluster store every limited request costs one IPC round-trip or one Redis call; logged-in users skip the `HttpServer` limiter as before (`_limiterSkip()`).

### Graceful shutdown

When the master receives a shutdown signal (`SIGTERM` / `SIGINT` by default):

1. Respawn is disabled — workers that exit during shutdown are not replaced.
2. Each worker receives `SIGTERM`, triggering `BackendApp`'s `async-exit-hook` which runs `ServiceManager.stopAll()` (HTTP draining, DB connections closed, etc.).
3. The master waits up to `shutdownTimeoutMs` for all workers to exit voluntarily.
4. Any worker still alive after the timeout is killed with `SIGKILL`.
5. The master exits with code `0`.

`shutdownTimeoutMs` should be larger than the worker-side timeout (10s in `BackendApp.start()`) so the worker has a chance to finish first.

### Crash backoff & circuit breaker

When a worker exits unexpectedly, respawn is delayed by a progressive backoff and bounded by a circuit breaker:

- The 1st crash respawns instantly, the 2nd after `1s`, the 3rd after `5s`, etc. (configurable via `respawn.backoffMs`).
- Crashes are tracked across a rolling window (`respawn.windowMs`, default `60s`).
- If more than `respawn.maxPerWindow` (default `5`) crashes occur within that window, the master halts the cluster with `process.exit(1)` so a process supervisor (systemd, Kubernetes, etc.) can restart it.

For more details see [`doc/cluster.md`](doc/cluster.md).

---

## Features

- [x] Schema declaration & validation (VTS)
- [x] Environment variable loading (dotenv)
- [x] JSON config loading with schema validation
- [x] Logging (Winston with daily rotation)
- [x] MariaDB (TypeORM), Redis, InfluxDB, ChromaDB
- [x] HTTP/HTTPS server (Express, rate limiting, helmet, session, CSRF)
  - [x] Swagger UI with auto-generated docs from schemas
  - [x] Unix socket HTTP server
  - [x] File upload helper
  - [x] AsyncLocalStorage request context
  - [x] Vite integration for frontend dev
  - [ ] WebSocket server
- [x] Service manager with dependency resolution and scheduling
- [x] Provider system
- [x] Plugin manager with Merkle-hash validation
  - [ ] Plugin signing (CA)
- [x] Crypto: PEM helper, certificate generator
- [x] ACL / RBAC
- [x] Cluster support with shared state (IPC / Redis)
  - [x] Events, RPC, mutex, window counters across workers
  - [x] Prometheus metrics summed over the workers (`MetricRegistry`)
  - [ ] DB history (change tracking)

---

## Used By

* **[PuppeteerCast](https://github.com/stefanwerfling/puppeteercast)** — Converts web browser content into live video streams via HTTP endpoints.

* **[FlyingFish](https://github.com/stefanwerfling/flyingfish)** *(coming soon)* — Reverse proxy manager with WebUI, DNS server, SSH server, DynDNS, UPNP, Let's Encrypt and more.

* **[MWPA](https://github.com/M-E-E-R-e-V/mwpa)** *(coming soon)* — Scientific observational data acquisition for marine mammal research.

---

## UI Framework

To build a frontend for your FigTree API, the companion framework [Bambooo](https://github.com/stefanwerfling/bambooo) can be used.