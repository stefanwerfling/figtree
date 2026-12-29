# Changelog

All notable changes to this project are documented in this file.

---

## [Unreleased]

### Added
- `MariaDBServiceOptions.charset` (default `MariaDBService.DEFAULT_CHARSET` = `utf8mb4_unicode_ci`) — the connection charset is now set explicitly instead of relying on the driver default (mysql2 3.x already uses utf8mb4; older stacks connected with utf8mb3 and rejected 4-byte characters). The TypeORM options are built in the new protected hook `MariaDBService._getDataSourceOptions()`.
- `ClusterQueue` — work queue with at-least-once delivery: `enqueue(payload, {delayMs, priority})`, `consume(handler, {concurrency})` (resolve = ack, throw = retry with exponential backoff, dead letter after `maxAttempts`), `stats()`, `deadLetters()`, `requeueDead()`, `purge()`. `RedisClusterQueue` on Redis Streams with a consumer group (two priority lanes, delayed messages and retries on the Redis clock, atomic Lua settle, renewal of running messages, takeover of messages of crashed consumers via `XAUTOCLAIM`, hash-tagged keys); `MemoryClusterQueue` with the same semantics in one process. See `doc/cluster.md`.
- `BaseHttpServerOptionSession.resave` (default `false`) and `save_uninitialized` (default `true`) — the express-session `resave` / `saveUninitialized` options are now configurable. `save_uninitialized: false` is recommended for API servers and with `DbSessionStore` (which never stores anonymous sessions): requests without a session cookie then cause no store write and no `Set-Cookie`.
- `BaseHttpServerOptions.publicDirBeforeSession` (default `false`) — serve `publicDir` before the body/cookie parsers, CSRF, session and plugin middleware: static files cost no session-store access and set no cookie. Only for public files — plugin middleware (e.g. auth for an admin UI) does not run for them.
- `SessionTouchThrottle` and the store options `SharedStoreSessionStore {touchAfterMs}` / `new DbSessionStore({touchAfterMs})` (default 60 s, capped at 10 % of the session maxAge, `0` = touch every time) — a session's TTL is refreshed at most once per window and process. With non-rolling sessions (the FigTree default) this never shortens the session lifetime: the browser cookie only moves on modification, and every modification is a full `set()`.
- `bench/` — reproducible benchmarks of the full request lifecycle (B0 reference floors, A0–A6 layer ablation, B1–B12 incl. DB, WebSocket and cluster), interleaved A/B mode against another build (`--variants base=…,new=… --rounds n`), CPU profile summary (`bench/profile.mjs`). No new dependencies. See `bench/README.md`.
- `BaseHttpServerOptionSession.cookie_name` and config `httpserver.session.cookie_name` (figtree-schemas) — name of the session cookie, default stays `connect.sid`. Browsers do not separate cookies by port, so two figtree apps under the same host name (e.g. `localhost:3590` and `localhost:8300`) overwrite each other's session and log the user out; give each app its own name.
- `BaseHttpServerOptionSession.same_site` / `http_only` / `secure` — the session cookie's `SameSite`, `httpOnly` and `Secure` attributes are now configurable. Defaults harden all consumers: `sameSite: 'lax'` (blocks the cookie from riding cross-site POST requests — a CSRF defence that is transparent to non-browser/native clients), `httpOnly: true`, and `secure` defaulting to `ssl_path !== ''` (override when TLS is terminated upstream).
- `HttpServer._limiterPaths(): string[]` — protected hook for the path prefixes the rate limiter is mounted on (default `['/json/']`). Override to also throttle other surfaces (e.g. a `/mobile/` API whose login/credential endpoints would otherwise be unthrottled and brute-forceable).
- `SharedStore.increment(key, windowMs)` / `decrement(key)` — atomic fixed-window counters (Redis: one Lua script `INCR` + `PEXPIRE`; IPC: serialized in the master). New abstract methods — custom `SharedStore` subclasses must implement them. New type `SharedStoreCounter`.
- `SharedStoreSessionStore` — express-session store on top of a `SharedStore`. `BaseHttpServer._getSessionStore()` uses it automatically when a cluster SharedStore is set up, so sessions are shared by all workers (IPC) or all hosts (Redis) — no sticky sessions needed. Logs a warning and falls back to `MemoryStore` when `cluster.enabled` is true but no store exists yet.
- `SharedStoreRateLimitStore` — express-rate-limit store on top of a `SharedStore`; resolves the cluster store per call (in-memory fallback until a cluster is set up). Used by the `HttpServer` limiter (prefix `rl:http:`, overridable via the new `HttpServer._limiterStore()`) and by `createBruteForceProtection()`, so limits are enforced cluster-wide instead of per worker.
- `createBruteForceProtection()` options `name` (counter prefix `rl:bf:<name>:` — set it in a cluster) and `store`.
- `ClusterRegistry.getStore()` and `getClusterSharedStore()` helper.
- `ClusterJobCoordinator` — bridge between `ServiceJobAbstract` and the cluster. Set up automatically by `BackendApp` when a `ClusterRegistry` exists. Each job run holds the lease `cron:lock:<name>` (renewed while running, held at least `_clusterLockMinHoldMs`), so a tick runs exactly once cluster-wide and never overlaps with the next tick; a crashed host's lock expires after `_clusterLockTtlMs`. Store unreachable → tick skipped. Logs the exclusivity scope (IPC = host, Redis = cluster) and warns on clock skew against Redis `TIME`. Job state in `cron:state:<name>`.
- Cluster-wide cron job view: `GET /v1/service/jobs/cluster` (`ServiceRoute`, schema `SchemaServiceClusterJobsResponse`) and `ClusterJobCoordinator.getClusterJobs()` — per-worker counters (registry namespace `cron-jobs`, incl. `skipCount`), shared state, lock, and `stale` for runs whose holder died.
- Cluster-wide invoke: `ClusterJobCoordinator.invoke(name)` runs a job once on whichever worker has it (Pub/Sub `cron:invoke`, honoring the lock). `ServiceManager.invokeService()` uses it for exclusive jobs and for jobs not registered on the answering worker — fixes `Service not found` when the invoke request hit an http worker while the job lives on the cron worker. Returns `ServiceInvokeResult {ranOn}`; the invoke route answers `started on <worker>`.
- `ServiceManager.getJobs()`, `ServiceJobAbstract.runManually()`, `ClusterRegistryOptions.workerId`, `ClusterJobCoordinator.describeJob()`.
- `ServiceJobAbstract`: `_clusterExclusive` (default `true`), `_clusterLockTtlMs` (60 s), `_clusterLockMinHoldMs` (5 s, capped at half the cron period), `getSkipCount()`, `isClusterExclusive()`; tick body moved to the protected `_runTick(fireDate?)` / `_executeTracked()`.
- `SharedStore.serverTime()` (default `null`; Redis: `TIME`) and `RedisClient.time()`.
- `TtlCache` — in-memory cache with lifetime, size limit and a generation (a load that started before `clear()` is not stored).
- `DBBatchInserter` + `DBBatchWriteService` — multi-row INSERTs for high-volume rows, flushed every second and on shutdown; failed rows kept, `maxPending` limit.
- `MetricRegistry`, `MetricCounter`, `MetricGauge`, `MetricHistogram` — Prometheus text format; `render()` sums counters and histograms of all cluster workers.
- `DbSessionStore` with entity `HttpSession`, `HttpSessionRepository` and migration `CreateTableHttpSession0000000000002` — express-session store in MariaDB for logged-in sessions only.
- `Logger.workerFilename()` — a cluster worker writes its own log file (`<role><worker id>` in the file name); previously all workers rotated the same file.
- `ClusterEvents` — Pub/Sub on the cluster store (`ev:<channel>`) with local dispatch without a cluster; `BackendApp.start()` attaches it after `_initServices()`.
- `ClusterRpc` — `expose(name, handler, {roles})` / `call(name, args, timeoutMs)` (runs directly on a worker of the role, otherwise on one that has it; timeout, error passed on) and `exposeAll` / `gather` (answers of all workers).
- `ClusterWindowCounter` — fixed-window counter per key on `SharedStore.increment()` with in-memory fallback (e.g. failed sign-ins).
- `BackendCluster.matchesRole(roles)` — the role rule of `ServiceManager.add()` as a helper.
- `ClusterMutex` (`run(fn)`, `runIfCluster(name, fn)`) — cluster-wide mutual exclusion on a `ClusterLease`: waits for the lease, renews it while `fn` runs, releases it afterwards. Options `ttlMs`, `retryMs`, `maxWaitMs`.
- `MariaDBService` options `clusterLock` (default `true`) and `clusterLockMaxWaitMs` — in a cluster, connect + migrations + setup hooks run under `ClusterMutex` `figtree:db-setup:<service name>`, one worker at a time; the others find nothing pending afterwards.
- `bootstrap()` option `roles` (map or function of the effective cluster block) — the app sets the worker roles; `cluster.roles` from the config is ignored with a warning.
- `IPCSharedStore.startPrimary()` and `BackendClusterOptions.ipcSharedStore` (default `true`; `bootstrap()` sets `false` for `sharedStore.type: 'redis'`) — `BackendCluster` starts the master side of the IPC store before forking.
- `IPCSharedStoreOptions.requestTimeoutMs` (default 10 s) — worker requests to the master reject after the timeout.
- Redis integration tests (`tests/integration/Redis/`, `RedisSharedStore`, `RedisLease`, `ClusterLeader`, shared sessions/limits across two connections). Skipped unless `FIGTREE_TEST_REDIS_URL` is set; `npm run test:redis` runs them against a throw-away Docker container.
- `IDBEntityProvider` plugin hook (`DBEntityProviders`, `DBEntityProviderType`): plugins contribute TypeORM entities, migrations and setup hooks to a `MariaDBService`. They are merged with the host's `DBLoader` result on every DataSource setup (start and restart); duplicates are removed, plugin setup hooks run after the host's, and a plugin hook with an id that is already used is skipped. `getTargetService()` picks one of several database services (default `'mariadb'`). A provider that throws is logged and skipped. Without plugin contributions the host lists reach TypeORM unchanged.
- `ServiceManager.getServicesOf(Class)` returns the registered services of a class.
- `HealthRoute` (`GET /json/v1/health`) and `IHealthCheckProvider` plugin hook (`HealthCheckProviders`, `HealthReporter`). The route answers HTTP 200 for `ok` / `degraded` and 503 for `error`, usable as load balancer / orchestrator probe. Services are judged by the status the health monitor maintains (no extra probe per request): a Critical or Important service that is not running means `error`, an Optional one `degraded`. Plugin checks run with a timeout (default 2 s, throw or timeout = failed) and can be non-critical. Reports are cached (default 1 s, concurrent requests share one evaluation). Secure defaults: no login required, but the per-check list (service and check names) only with `details: true`. Not registered automatically.
- `ILoggerTransportProvider` plugin hook (`LoggerTransportProviders`): plugins contribute winston transports (Sentry, Loki, Datadog, ...). `BackendApp` adds them right after the plugins are loaded (`_initLoggerFromPlugins()`), so they receive log entries from that point on, not the early startup ones; on shutdown they are removed and closed after all services stopped. A failing provider is logged and skipped; a transport instance is only added once.
- `IClusterPublishableProvider` plugin hook (`ClusterPublishableProviders`): plugins share their own state snapshots through the `ClusterRegistry` heartbeat. `BackendApp` registers them after all services started, before the first heartbeat (only when a `ClusterRegistry` is set up). A publishable whose namespace is already registered (e.g. `service-manager`) is skipped with a warning, because the namespace is part of the store key and would overwrite the other entry. New `ClusterRegistry.getNamespaces()`.
- `IConfigSchemaProvider` plugin hook (`ConfigSchemaProviders`) and plugin config sections: plugins read their own section from the host config file under `plugin_config.<key>` (`Config.getInstance().getPluginConfig(key)`). The config file is loaded before the plugins, so `Config.load()` sets the `plugin_config` key aside before the host schema validates the file — host schemas reject unknown keys, so without this a plugin section would have kept the backend from starting. `BackendApp` validates each section against the plugin's schema right after the plugins are loaded, before plugin services, routes and cron jobs start (`_validatePluginConfigs()`); an invalid section, or a missing one the plugin marks as required, aborts the start like an invalid host config. Sections no plugin claims are only reported. A host schema that declares `plugin_config` itself keeps validating it. New `Config.PLUGIN_CONFIG_KEY`, `getPluginConfig()`, `getPluginConfigKeys()`, `validatePluginConfig()`.
- `ISwaggerExtensionProvider` plugin hook (`SwaggerExtensionProviders`): plugins add tags, servers, security schemes and global security requirements to the OpenAPI document. New `SwaggerUIRoute.getSpec()` merges them into a copy of the spec on every request, so entries do not accumulate; the host's definitions win (existing tags / servers are not duplicated, a taken security scheme name is skipped with a warning). A failing provider is logged and skipped.
- WebSocket broadcasts: `WebSocketServer.broadcast(path, message)` sends a JSON message to every connection of an endpoint on all workers of the cluster (through `ClusterEvents`, channel `ws:broadcast`; without a cluster on this process), `broadcastLocal()` only on this worker and returns the number of connections. `WebSocketEndpoint.acceptsBroadcast(ctx, message)` decides per connection (rooms, per-user messages); it runs on the worker holding the connection, so it also works cluster-wide. The message is serialized once per worker; a stopped server unsubscribes.
- CLI commands in the host app: `node app.js [--config=...] -- <command> [args] [--flags]` runs a command instead of the server start, with config, logger and plugins loaded. A command (`CliCommand`) lists the services it needs; only those are started (with their dependencies) and all running services are stopped afterwards. The command's return value is the process exit code (a throw gives 1). Commands come from the host (`BackendApp._getCliCommands()`) and from plugins (`ICliCommandProvider` hook, `CliCommandProviders`); the host wins on a duplicate name. `-- help` lists them, an unknown name lists them with exit code 1. `Args.get()` stops parsing at `--` (`Args.getAppArgv()`, `Args.getCommandArgv()`), and `bootstrap()` runs a command in-process even with cluster mode enabled.
- `.env` files are now loaded with `--envargs=1` (`Config.load(file, useEnv=true)`): first the `.env` next to the config file, then the one in the working directory. Variables already set in the environment (Docker `-e` / `env_file`) are not overwritten; the config-dir file wins over the cwd file.
- `VtsSchemaCompiler` (`src/VtsExtend`, exported together with `VtsSchemaValidate` / `VtsSchemaError`) — compiled schema validation on top of vts `SchemaCompiler` (peer `vts` pinned to `OpenSourcePKG/vts#7253349`); `DefaultRoute`, `WebSocketServer` and `VtsSchemaValidate` validate through it. Valid data: 2.0–5.9× faster than `validate()` (object 2.4×, 100-item list 2.1×, enum/or list 5.9×); schemas prepared with `{arrays: 'index'}` — by hand (`VtsSchemaCompiler.prepare()` / `SchemaCompiler.prepare()`) or generated by vtseditor's per-schema **Compiled** option — 3.4–6.4× (list 4.0×), the cache lives in vts, so that mode is kept. Same results and errors as `validate()`: the compiled check only answers true where `validate()` does, everything else runs through `validate()`. Only exception: where vts itself throws (an invalid data key named like an `Object.prototype` member, e.g. `constructor`, inside an `or()` whose other branch matches) the compiled path answers correctly. Compiling **freezes** the schema structure (schema objects, item maps, `or()` lists) — a later change throws a `TypeError`; options and enum objects stay live. `VtsSchemaCompiler.setEnabled(false)` turns it off. Compiled types (`CompiledSchema`, `SchemaCompilerOptions`) come from `vts`.

### Changed
- `vts` is pinned to `OpenSourcePKG/vts#9b4ed6a` (5.1.0) instead of the unpinned `main` branch — installs were not reproducible (no lockfile). The commit is the one `figtree-schemas` and `vtseditor` resolve today, so npm keeps a single `vts` copy (two copies would break the `instanceof` checks for optional/discriminator schemas). FigTree builds and passes its tests against 5.1.0.
- **Fix:** `ViteHttpServer` answered every request with 404: Vite ran with `appType: 'spa'`, whose own not-found handler sits in front of the FigTree routes and the `index.html` fallback. Vite now runs with `appType: 'custom'` and `root: vitePublicDir` (was `process.cwd()`); the SPA fallback is registered after the routes and `publicDir` and only answers GET/HEAD requests that accept HTML. `setup()` now also installs plugin middleware (`_initExpressUsePlugins()` was skipped). New `stopVite()` closes the Vite dev server (watcher, HMR) on shutdown.
- **Performance — sessions:** `BaseHttpServer` uses `resave: false` (was `true`). Unmodified sessions are no longer written back on every request; measured with the IPC store −1 store write per request and +27 % throughput for logged-in requests, with `DbSessionStore` +44 % (one `UPSERT` less per request), 4-worker cluster +24 %. Set `session.resave: true` to restore the old behaviour.
- **Fix:** `SharedStoreSessionStore.touch()` wrote the request's own copy of the session (`set()`): a parallel unmodified request could overwrite a login/logout made in the meantime or resurrect a destroyed session. It now only refreshes the TTL of the stored value and does nothing when the session is gone.
- `DbSessionStore.touch()` skips anonymous sessions (they have no row) and is throttled; `set()` of an anonymous session skips the `DELETE` when this process's `get()` just found no row.
- `HttpServer`: helmet runs first (before parsers, CSRF and session), so responses ended early — invalid JSON (400), CSRF errors, static files — carry the security headers as well. One `helmet({contentSecurityPolicy})` call replaces `helmet()` + `helmet.contentSecurityPolicy()` (identical headers, covered by a test).
- `BaseHttpServer`: the per-request `silly` log line is only built when the level is enabled (winston formats before filtering, ~9 µs per request).
- **Fix:** `BackendCluster` did not start the master side of the `IPCSharedStore`; workers using an IPC store waited forever for answers unless the app called `init()` in the master itself. A second `init()` in the master no longer registers a second listener (writes were applied twice).
- **Fix:** worker requests of `IPCSharedStore` had no timeout and hung forever when the master did not answer.
- `setupClusterRegistryFromConfig()` uses the IPC store when `cluster.enabled` is true but `cluster.sharedStore` is missing (previously it returned `null`, while `bootstrap()` already treated a missing block as IPC).
- The session cookie now carries `SameSite=Lax` and `HttpOnly` by default (previously neither was set explicitly). Set `same_site`/`http_only` in the session options to restore the old behaviour if a deployment relied on it.
- `RedisSharedStore.clear()` now throws when the namespace is empty instead of calling `FLUSHDB` — it previously wiped the entire Redis database. Use `RedisClient.clearAll()` explicitly if that is intended.
- **Fix:** `POST /v1/service/invoke` checked `accessRights.stop` instead of `accessRights.invoke`. It now checks `invoke` — if you granted these rights differently, review who may invoke services.
- `ServiceManager.invokeService()` now returns `ServiceInvokeResult` instead of `void`, and throws when a cluster-wide invoke finds the job busy or nowhere.
- **Cron jobs in a cluster run each tick once**: with a cluster SharedStore, several workers/hosts holding the same job no longer all execute it — one wins the lock, the others skip. Set `_clusterExclusive = false` on a job to keep running it on every worker.
- `examples/cluster`: removed the log-only `ClusterLeader` cron gate (jobs are exclusive by default now); added `LocalCacheSweepJob` as opt-out example.
- `createBruteForceProtection()` without `name` now auto-numbers its counter prefix (`bf1`, `bf2`, …). Behaviour without a cluster is unchanged.

---
- **Fix:** MariaDB repository singletons (`DBRepository`, `DBRepositoryUnid`, `DBRepositoryBase`) no longer cache the TypeORM repository from construction time. `_repository` is now a getter that resolves against the current DataSource (`await this._repository` keeps working). Before, a repository stayed bound to the DataSource that existed when its singleton was created: after `stop()` → `start()` it failed permanently with `Connection is not established`, and a singleton created before `DBHelper.init()` stayed rejected forever and raised an unhandled rejection. Reproduced against MariaDB 11.8.
- **Fix:** `DBHelper.init()` closes the DataSource it replaces (repeated `start()` after a failed health check leaked the old connection pool). If the new DataSource fails to initialize, the old one is kept.
- **Fix:** plugin services, cron jobs and ACL controllers (`IServiceProvider`, `ICronJobProvider`, `IACLContributionProvider`) were never picked up in a real `BackendApp`. Plugins register their providers in `onEnable()`, which runs inside `PluginService.start()` during `startAll()`, but the providers were collected before `startAll()`. `BackendApp.start()` now starts every registered `PluginService` first (`_startPluginServices()`), and `ServiceManager.startAll()` skips services that are already started. The start order does not change when the `PluginService` is registered first, which all examples and known hosts do.
- **Fix:** Swagger docs listed every enum without values (`oneOf: []`), because the converter expected the vts enum description as an array while vts describes it as an object; array schemas now also document their element type (`items`).
- **Fix:** `ServiceManager.stopAll()` logged a warning with stack trace for every service that was not running (never started, failed to start); it now skips them.
- **Security:** peer dependency minimums raised to versions with fixes — `typeorm` 0.3.20 → 0.3.31 (SQL injection in `save`/`update` and `orderBy`, GHSA-q2pj-6v73-8rgj), `express` ^5.3.0 (pulls in fixed `proxy-addr` — IP spoofing behind `trust proxy`, `body-parser`, `qs`, `path-to-regexp`), `mysql2` ^3.25.0 (SQL injection under `NO_BACKSLASH_ESCAPES`), `uuid` ^11.1.1. `npm audit` drops from 34 to 10 findings (0 high; the rest is dev-only or has no fix in range).
- Peer dependencies now declare the packages `dist/` imports at runtime: `figtree-schemas` (was dev-only), `winston-transport` and `body-parser` (were only present transitively).
- **Fix:** `QdrantDbCollection.search()` uses the Query API — `@qdrant/js-client-rest` 1.21 (inside the declared `^1.18.0` range) removed `search()`, so the call failed with "is not a function" on a fresh install.
- **Fix:** `FileHelper.create()` with a stream: compiles against current `@types/node` 22 and rejects a non-readable stream with a clear `TypeError`.
- Dev: `chromadb` pinned to `~3.3.3` for the build — the typings of chromadb ≥ 3.4 import `@hey-api/client-fetch`, which chromadb only lists as a devDependency.
- Dev: `vitest` 3 → 5 (closes the two critical `tinypool` advisories and the `@vitest/mocker` ones; dev-only, no API change for consumers). `npm audit`: 10 → 7 findings, 0 critical.
- Dev: `npm run typecheck` (`tsconfig.test.json`) type-checks `src/` and `tests/` — the tests were never type-checked (excluded from `tsconfig.json`, vitest strips types). Fixed the 22 errors it found, all in test stubs (loader stubs as `DBLoader` subclasses, `super.getSingleInstance()` like the real repositories, handler and return types).
- `figtree-schemas` pinned to commit `e386e19` (dev and peer) — like `vts`, so a change on its default branch no longer reaches installs unreviewed.
- Dev: GitHub Actions CI (`.github/workflows/ci.yml`) on push to `main` and on pull requests — Node 22 and 24: install, build, check that the committed `dist/` matches the build, typecheck, lint, tests including the Redis integration tests (Redis service container).
- **Fix:** the `.env` loading (`Config._loadEnvFile()`, added 2026-04-08) was never called — `dotenv` was a dependency, but no `.env` file was ever read.
- `dotenv` 17 → 18; its new "injected env" stderr line is turned off (`quiet`), figtree logs the loaded file itself.
- Removed the peer dependency `uuid` (and `@types/uuid`): the fallback session secret (when `httpserver.session.secret` is not configured) now uses `crypto.randomBytes(32)` — 256 random bits instead of a 122-bit UUID v4. Still random per process, as before.
- Dev: `@typescript-eslint` 8.77 → 8.79 (in range).
- **Breaking (peer):** `redis` 4 → 5 (`^5.12.5`). `RedisClient` keeps its API; inside it `scanIterator` now handles key batches, `TIME` is read from the `[seconds, microseconds]` reply, and `disconnect()` calls `destroy()` (the v5 name of v4's `disconnect`). Code that uses `RedisClient.getClient()` directly must follow the [v4 → v5 guide](https://github.com/redis/node-redis/blob/master/docs/v4-to-v5.md). redis 6 needs typeorm 1.x (typeorm 0.3 allows redis ≤ 5) and follows with that update.
- **Breaking (peer):** `express-rate-limit` 7 → 8 (`^8.7.6`). IPv6 clients are now counted per /56 subnet (upstream default), so rotating addresses inside one allocation no longer resets the limit; IPv4 is still per address. Brings the 8.x security fixes (GHSA-46wh-pxpv-q5gq, GHSA-j3cq-92fq-qg5f, GHSA-cppf-2hm6-mrvm). `SharedStoreRateLimitStore` needs no change.
- **Breaking (peer):** `helmet` 8 → 9 (`^9.0.0`, needs Node 22+). The response headers with figtree's CSP are byte-identical to helmet 8 (compared). Custom `_getCspDirectives()` overrides must return strings / arrays / Sets (no other iterables).
- **Breaking (peer, optional):** `vite` 7 → 8 (`^8.4.6`, Node 20.19+ / 22.12+). `ViteHttpServer` attaches the HMR WebSocket via `server.ws.server` (`hmr.server` is deprecated in Vite 8); page, `/@vite/client`, modules and HMR (`connected` → reload on change) verified against a running server.
- `express-rate-limit` is imported via the named `rateLimit` export — the default export is deprecated since 8.7.6 and printed a `WRN_ERL_DEPRECATED_DEFAULT_EXPORT` warning.
- Dev: ESLint 9 → 10 with a flat config (`eslint.config.js`, `npm run lint`); `.eslintrc.json` and `ESLINT_USE_FLAT_CONFIG=false` are gone. The 204 active rules keep their severity and options (compared via `--print-config`). Dropped `eslint-plugin-import` (no ESLint 10 support; its only rule `import/extensions` is enforced by TypeScript's NodeNext resolution, TS2835) and replaced the deprecated `@stylistic/eslint-plugin-ts` with `@stylistic/eslint-plugin` (same rules, `@stylistic/*` names). `eslint-plugin-prefer-arrow` runs through a small `getSourceCode` shim. Removed 4 stale `eslint-disable` comments the flat config now reports.
- Dev: TypeScript 5.9 → 6.0. `dist/` is byte-identical except the 4 entity files below. Removed `baseUrl` from `tsconfig.json` (deprecated in 6.0, removed in 7.0; without `paths` it had no effect — no bare project imports). TypeScript 7 waits until typescript-eslint supports it as the `typescript` package (today only as `@typescript/native` alongside).
- **Fix:** `dist/` imported `tslib` at runtime (`importHelpers` — the decorator helpers of the 4 TypeORM entity files) without declaring it; it only resolved because typeorm happens to depend on it. `importHelpers` is off now: the helpers are inlined into those 4 files, no `tslib` import left. Entity metadata checked at runtime.
- **Breaking:** peer `typeorm` 0.3.31 → ^1.1.4 (needs Node ^20.19 / ^22.13 / >=24.11). `DataSourceOptions.name` no longer exists, so `DBHelper.init(options, useHistory, sourceName = 'default')` takes the source name as a third parameter instead. With typeorm 1 a `null`/`undefined` value in find/update/delete criteria throws instead of being dropped — on 0.3, `DBRepository.findOne(undefined)` returned an arbitrary row (now covered by a test). Consumer code using removed typeorm APIs (`findByIds`, `Connection`, string-array `select`/`relations`, …) must be migrated, see https://typeorm.io/docs/releases/1.0/upgrading-from-0.3.
- **Breaking:** peer `redis` ^5.12.5 → ^6.4.0 (unblocked by typeorm 1). The client now speaks RESP3 by default and has a 5 s command timeout; figtree uses no blocking commands and no `hGetAll`, Redis integration tests pass unchanged.
- Tests: MariaDB integration tests (`tests/integration/MariaDb`, `npm run test:mariadb`, MariaDB service in CI) for the default migrations, entities and repositories. `vitest.config.ts` enables legacy decorators for test files.
- **Fix:** entity `HttpSession` did not match its migration `CreateTableHttpSession0000000000002` (generated index names instead of `idx_http_session_*`, `unid` VARCHAR(36) from `DBBaseEntityUnid` instead of CHAR(36)). With `synchronize: true` (the `MariaDBService` default) typeorm dropped and re-added `unid` on start: with two or more sessions the boot failed with `Duplicate entry '' for key 'PRIMARY'` and left the table without `unid`, so no session could be written anymore. The entity now declares the migration's columns and index names (own CHAR(36) primary key on `BaseEntity`); the table is unchanged, no new migration. Covered by MariaDB tests (schema drift + restart with `synchronize: true`). The remaining `db_setup_state.appliedAt` re-statement is a typeorm no-op (identical DDL, checked).
- **Fix / Breaking:** CSRF protection rewritten without `csurf` (unmaintained, pulled in `cookie@0.4` with GHSA-pxg6-pf52-xh8x; peer + `@types/csurf` removed). The old option was unusable: csurf ran before the session middleware, so `cookie: false` answered every request with 500 `misconfigured csrf`, and `cookie: true` rejected every POST because no token was handed out. New `CsrfProtection` (after the session): tokens `salt.hmac(secret, salt)`, delivered in the cookie `XSRF-TOKEN` and `req.csrfToken()`, checked from `X-CSRF-Token` / `X-XSRF-Token` / `body._csrf` in constant time; a rejected token answers 403 JSON instead of 500. `cookie: false` without session fails at setup. Config schema unchanged.
- **Fix:** a `HttpServer` without the session option answered every request with 500 (`Session.isUserLogin(undefined)` in the rate limiter skip); `isUserLogin` now returns false without session.
- **Breaking (deps):** `node-schedule` (+ `@types/node-schedule`) replaced by own `CronExpression` / `CronScheduler` (`src/Utils/Cron`, exported) — removes the vulnerable `cron-parser` from the tree. Same format (5 fields, or 6 with seconds; lists, ranges, steps, month/day names, dom OR dow) and the same DST behaviour as node-schedule, checked differentially against node-schedule's parser (0 mismatches over Europe/Berlin, America/New_York and UTC). `ServiceJobAbstract._scheduler` is a `CronScheduler` now; a malformed cron makes `start()` throw (status Error) instead of silently never running. `L`/`W`/`#` are not supported.

## [1.1.0] - 2026-06-10

### Added
- `ServiceAbstract.healthCheck(): Promise<boolean>` — new method, default implementation returns `_status === Success`. Subclasses that own an external resource (DB, socket, remote API) override to perform a real liveness probe.
- `ServiceAbstract.markUnhealthy(reason)` — framework-internal hook used by the monitor to flip a Success service to Error when its probe fails.
- `ServiceManager`: health monitor — interval-driven loop (`startMonitor` / `stopMonitor`, default 5 s cadence) that retries Important services in `Error` / `None` once their dependencies become `Success`, and periodically probes Important services in `Success` via `healthCheck()` (per-service throttled by `healthCheckIntervalMs`, default 30 s). A failing probe flips status to Error so the next tick can attempt recovery.
- `ServiceManager` constructor options: `startAllTimeoutMs`, `monitorIntervalMs`, `healthCheckIntervalMs`, `autoStartMonitor`. Backward-compatible — the no-arg constructor still works.
- `ServiceManager.runMonitorTick()` — public hook to drive the monitor synchronously in tests.
- `MariaDBService.healthCheck()` override — probes the default DataSource with `SELECT 1`. With `DBHelper.ensureInitialized`'s 5×3 s reconnect, brief MariaDB blips (backup-induced or otherwise) recover inside the probe itself.
- `doc/service-lifecycle.md` — new documentation page covering status model, startup/runtime/shutdown phases, the monitor contract, and how to write a service that participates in health monitoring.
- 16 new tests (`ServiceAbstract.test.ts` × 5, `ServiceManager.test.ts` × 8 monitor scenarios, `MariaDBService.test.ts` × 3).

### Changed
- `ServiceManager.startAll()` waiting loop is now **bounded** by `startAllTimeoutMs` (default 30 s). The previous unbounded loop polled forever — a service whose `start()` failed once was never retried, so every dependent stayed in the wait queue indefinitely (observed: a backend restart during a MariaDB backup left every cron job permanently absent). Services still waiting after the deadline are handed off to the new health monitor.
- `ServiceManager.startAll()` poll cadence reduced from 1 s to 500 ms inside the bounded window, since the budget is now finite.
- `ServiceManager.stopAll()` calls `stopMonitor()` before walking the services, so a shutdown mid-monitor-tick doesn't race against incoming retries.

## [Unreleased] - 2026-05-03

### Added
- `BackendCluster`: Graceful shutdown — master propagates `SIGTERM`/`SIGINT` to workers, waits up to `shutdownTimeoutMs`, then `SIGKILL`s holdouts. Respawn is disabled during shutdown.
- `BackendCluster`: Crash backoff with circuit breaker — respawns are delayed by a configurable backoff sequence (default `[0, 1000, 5000, 15000, 30000]` ms); if more than `maxPerWindow` crashes (default 5) happen within `windowMs` (default 60s), the master halts the cluster with `process.exit(1)` so a supervisor (systemd, k8s) can restart it.
- `BackendCluster`: Worker roles — new `roles?: Record<string, number>` option assigns each worker a logical role (e.g. `{http: 4, cron: 1}`), propagated via `WORKER_ROLE` env. Crash respawn preserves the role.
- `BackendCluster.getWorkerId()`: Returns a stable `<hostname>:<pid>` identifier for the current process; works in single-process and clustered modes.
- `BackendCluster.getWorkerRole()`: Returns the current worker role or `'default'` when not in a role-based cluster.
- `ServiceManager.add(service, roles?)`: Optional role filter — service is silently skipped when the current `WORKER_ROLE` doesn't match. In single-process mode (no `WORKER_ROLE`), the filter is inactive.
- `BackendClusterOptions`: New `shutdownTimeoutMs`, `shutdownSignals`, `respawn`, and `roles` options.
- `BackendClusterRespawnOptions`, `BackendClusterRoles`: New exported types.
- `SharedStore`: Pub/Sub support — new abstract `publish(channel, message)`, `subscribe(channel, callback)`, `unsubscribe(channel, callback?)` methods plus exported `SharedStoreSubscriber<T>` type.
- `IPCSharedStore`: Pub/Sub via master broker — workers send publishes to the master, which fans out to all live workers and to its own local subscribers. Multiple subscribers per channel; subscriber errors are isolated (logged, do not affect siblings).
- `RedisSharedStore`: Pub/Sub via native Redis Pub/Sub — uses a lazy-created subscriber connection (Redis requires a separate connection because a subscribed connection cannot issue regular commands). Channel names are namespaced like KV keys.
- `RedisClient`: New public `subscribe(channel, callback)`, `unsubscribe(channel)`, and `duplicate()` methods. Constructor now stores its options for `duplicate()`. New `scanKeys(pattern)` and optional `ttlMs` parameter on `set()`.
- `SharedStore`: Optional `ttlMs` parameter on `set(key, value, ttlMs?)` — Redis uses native `PX`, IPC simulates via `setTimeout` in master.
- `SharedStore`: New `keys(prefix?)` method — returns all keys (optionally filtered by prefix). Redis uses `SCAN`, IPC iterates the master map and filters.
- `ClusterPublishable` interface (`src/Cluster/ClusterPublishable.ts`): Two-method interface (`getNamespace()`, `serialize()`) any class can implement to publish its state cluster-wide.
- `ClusterRegistry` class (`src/Cluster/ClusterRegistry.ts`): Heartbeat-based registry built on `SharedStore`. Each tick serializes every registered publishable and writes it to `cluster:<namespace>:<workerId>` with TTL. `queryAll<T>(namespace)` returns `Record<workerId, T>` cluster-wide. Supports singleton (`initialize`/`getInstance`) or direct instantiation.
- `tests/unit/Cluster/ClusterRegistry.test.ts`: 11 tests covering registration, querying, heartbeat, async serialize, error isolation, and singleton helpers.
- `ServiceManager`: implements `ClusterPublishable` (namespace `'service-manager'`, payload = `getInfoList()`). Exported `SERVICE_MANAGER_NAMESPACE` constant.
- `BackendApp`: auto-wires `ClusterRegistry` lifecycle — when a `ClusterRegistry` singleton was initialized in `_initServices()`, the local `ServiceManager` is registered automatically and the registry is started after services are up / stopped before services on shutdown.
- `ServiceRoute`: new `GET /v1/service/status/cluster` endpoint aggregating `ServiceInfoEntry` lists across all workers and hosts via `ClusterRegistry`. Falls back to a local-only view when no `ClusterRegistry` is configured. New optional `accessRights.clusterStatus` ACL right on `ServiceRouteACLRights` (defaults to `accessRights.status`).
- `SchemaServiceClusterStatusResponse` / `ServiceClusterStatusResponse` exported from `ServiceRoute.ts`.
- 3 additional `ServiceManager` tests for `ClusterPublishable` conformance.
- `ClusterLease` (`src/Cluster/ClusterLease.ts`): Abstract distributed-lease primitive with `acquire / renew / release / isHolder / getName`. Backed by atomic operations in the underlying `SharedStore`.
- `IPCLease` / `RedisLease`: Concrete implementations. IPC uses master-process atomic map operations; Redis uses `SET NX PX` for acquire and two tiny server-side Lua scripts (compare-and-set + compare-and-delete) for renew and release. Each lease holder has a randomly generated nonce so a stale renewal cannot overwrite another holder.
- `SharedStore`: New abstract `createLease(name, options?)` method.
- `RedisClient`: New public `setIfAbsent / compareAndSet / deleteIfEqual` methods (CAS primitives used by `RedisLease` — Lua scripts are an internal implementation detail, hidden from user code).
- `ClusterLeader` (`src/Cluster/ClusterLeader.ts`): Lifecycle abstraction on top of `ClusterLease`. `start()` / `stop()`, `isLeader()`, `onLeaderElected(cb)`, `onLeaderLost(cb)`. Internal renew/retry loop with configurable `ttlMs` (default 15s) / `renewMs` (default `ttlMs/3`) / `retryMs` (default 5s). At-most-one leader cluster-wide; failover within `ttlMs`.
- `tests/unit/Cluster/IPCLease.test.ts`: 10 tests for the IPC lease (acquire, contention, expiry, renew, release, getName).
- `tests/unit/Cluster/ClusterLeader.test.ts`: 6 tests for the leader lifecycle (election, contention, loss, takeover, idempotent start, callback error isolation).
- `bootstrap()` (`src/Application/bootstrap.ts`): One-line entry point — reads `config.json`, decides between `BackendCluster` (when `cluster.enabled === true`) or a thin single-process wrapper, then returns a `start()`-able object. In a forked worker, returns a wrapper that just runs the BackendApp; the actual config validation happens inside `BackendApp.start()`.
- `setupClusterRegistryFromConfig()` (`src/Cluster/setupClusterRegistry.ts`): Auto-wire helper — reads `cluster.sharedStore` and instantiates either `IPCSharedStore` or `RedisSharedStore`, calls `init()`, then `ClusterRegistry.initialize(store)`. Returns `{ store, registry }` or `null` when cluster is not enabled. For the Redis variant, requires an initialized `RedisClient` singleton (or pass one via `options.redisClient`).
- `ConfigBackend._loadEnvCluster()`: Maps the `CLUSTER_*` env variables (`CLUSTER_ENABLED`, `CLUSTER_WORKERS`, `CLUSTER_SHUTDOWN_TIMEOUT_MS`, `CLUSTER_SHARED_STORE_TYPE`, `CLUSTER_SHARED_STORE_NAMESPACE`) onto the `cluster` config block.
- `RedisClient.connect()`: Now idempotent — checks `_client.isOpen` first. Safe to call from multiple call sites (e.g. `RedisDBService.start()` and `RedisSharedStore.init()`) without race conditions.
- 18 new tests for `bootstrap`, `setupClusterRegistryFromConfig`, and the cluster env mapping.
- `examples/single-process/` and `examples/cluster/` — two complete, self-contained example backends moved out of `src/`. Each ships with its own `main.ts`, `config.json`, `tsconfig.json`, and `README.md`. The cluster example demonstrates `bootstrap()`, `setupClusterRegistryFromConfig()`, role-filtered services (`http` / `cron`), a sample `ServiceJobAbstract` cron job, and a `ClusterLeader`-gated cron worker for multi-host setups.
- `package.json`: new `files` field (`["dist", "README.md", "CHANGELOG.md", "LICENSE"]`) so `examples/` and other dev artifacts are excluded from the published npm package.
- Root `tsconfig.json`: explicit `exclude` for `examples`, `tests`, `dist`, `node_modules`.

### Removed
- `src/Example/` — replaced by the two self-contained packages under `examples/`.

### Fixed
- `bootstrap()`: now resolves the config file via `--config=<path>` from the CLI (parsed via `Args.get(SchemaDefaultArgs)`) and applies `CLUSTER_*` env variables on top. Previously the master only looked at `./config.json` in the current working directory, which meant `npx tsx examples/cluster/main.ts --config=examples/cluster/config.json` would silently fall through to single-process mode because the master never saw the flag. Cluster mode can now also be enabled with env vars alone (no config file required).
- 3 new tests covering the new env-override and CLI-flag pathways.

### Plugin extension points

- `PluginManager`: package.json key is now configurable via `pluginKey` option (default `'figtree'`, was hard-coded `'flyingfish'`). Plugins shipping for a specific host can choose a host-specific key.
- New `IHttpMiddlewareProvider` / `HttpMiddlewareProviders` / `HttpMiddlewareProviderType`: plugins can contribute Express middleware that auto-installs in `BaseHttpServer._initExpressUsePlugins()` between the standard pre-route middleware and the application routes.
- `BaseHttpServer._initExpressUsePlugins()`: new step in `setup()` — queries `HttpMiddlewareProviders` via `PluginManager` and `app.use()`s every returned handler. No-op when no `PluginManager` is initialized.
- New `OnBackendLifecycleEvent` (`src/Plugins/OnBackendLifecycleEvent.ts`): plugin event with `onStart()` / `onStop()` hooks. `BackendApp.start()` fires `onStart` after services are up and the cluster registry is running; the exit hook fires `onStop` BEFORE `ServiceManager.stopAll()`, so plugins can flush state while the backend is still operational.
- `examples/plugin/`: new self-contained example with a host backend and a plugin (`my-plugin`). The plugin demonstrates the available extension points — a route (`HelloRoute` via `IHttpRouteProvider`), middleware (`X-Request-Id` via `IHttpMiddlewareProvider`), a WebSocket endpoint (`EchoWebSocketEndpoint` via `IWebSocketEndpointProvider`), and lifecycle hooks (`OnBackendLifecycleEvent`).

### WebSocket server

- `WebSocketServer` (`src/Server/HttpServer/WebSocket/WebSocketServer.ts`): real WebSocket implementation built on `ws` (8.x), replacing the previous `HttpWebSocketServer` stub. Hangs off `BaseHttpServer.getServer()` via `noServer: true`. Per-path endpoint routing (exact match), heartbeat (default 30s ping/pong, terminates dead clients), graceful drain on `stop()`, configurable `maxPayloadBytes` (default 1 MB).
- Session integration: when an endpoint declares `sessionSchema`, the upgrade request is run through `BaseHttpServer.getSessionParser()` so `req.session` is populated and `ctx.session` / `ctx.sessionId` are available in handlers. Schema-invalid sessions cause a `401 Unauthorized` rejection at the upgrade stage.
- ACL integration: when an endpoint declares `aclRight`, the role on `req.session.user.role` is checked via `ACL.getInstance().checkAccess()` before the WS handshake completes; failures yield 401/403.
- Schema validation: when `bodySchema` is set, every incoming text message is JSON-decoded and validated; on failure the connection is closed with `INVALID_PAYLOAD` (4400).
- `WebSocketEndpoint` abstract class: `getPath()`, `getOptions()`, `onConnect()`, `onMessage()`, `onClose()`. Generic over `TBody` and `TSession`.
- `WebSocketEndpointLoader` analog to `HttpRouteLoader`. Optional `wsOptions` argument on `HttpService` constructor — `{ loader, server? }`.
- `IWebSocketEndpointProvider` plugin extension point analog to `IHttpRouteProvider` — plugins can contribute WebSocket endpoints via `AProviderOnLoadEvent`. New `WebSocketEndpointProviders` collects them.
- `WebSocketCloseCode` enum with figtree-specific 4xxx codes: `INVALID_PAYLOAD` (4400), `UNAUTHORIZED` (4401), `FORBIDDEN` (4403), `HEARTBEAT_TIMEOUT` (4408), `SHUTDOWN` (4503).
- New peer dependency entry: `@types/ws` (optional).
- `tests/integration/Server/WebSocketServer.test.ts`: integration tests covering echo, schema-invalid input, invalid JSON, session-schema rejection, and post-stop upgrade refusal.
- `tests/unit/Application/BackendCluster.test.ts`, `tests/unit/Service/ServiceManager.test.ts`, `tests/unit/SharedStore/IPCSharedStore.test.ts`: Unit tests for worker identity, role helpers, the role filter, and IPC Pub/Sub behavior (21 new tests).
- `doc/cluster.md`: Comprehensive cluster guide covering startup, crash respawn (backoff + circuit breaker), graceful shutdown, worker roles, Pub/Sub, layered cluster architecture, shared state, and roadmap.
- `CLAUDE.md`: ESLint commands and lint conventions documented.

### Improved
- ESLint: Project lint count reduced from 200 errors to 0.
  - `.eslintrc.json`: Added `globals` for `NodeJS`, `BufferEncoding`, `NonSharedBuffer` (TypeScript ambient types), and `argsIgnorePattern`/`varsIgnorePattern`/`caughtErrorsIgnorePattern` (`^_`) to honor the existing `_`-prefix convention. Removed obsolete `jest` plugin reference (project uses Vitest).
  - Replaced `Function` parameter types with concrete constructor signatures in `DBLoader` and `PluginManager`.
  - `MerkleTreeRootHash.fromFolder` and `HttpRouteProviders.getProvidersRoutes`: Sequential `await` loops replaced with `Promise.all` (independent operations, order preserved).
  - Sequential `await`-in-loop patterns annotated with `eslint-disable-next-line no-await-in-loop` plus a one-line reason where parallelism is not safe (retry loops, dependency-ordered start/stop, short-circuit access checks).
- `MerkleTreeRootHash._buildMerkleRoot`: Replaced parameter reassignment with a local `level` variable.
- `Crypto/MerkleTreeRootHash`, `HttpRouteProviders`: Folder hashing and provider route loading now run in parallel.
- Various: Removed dead imports, prefixed unused parameters with `_`, added missing return types and accessibility modifiers, added `{ cause }` to wrapped errors in `ServiceManager._startService`, replaced negated conditions with `??` where applicable.

---

## [1.0.21] - 2026-04-14 (updated)

### Added (tests & docs)
- `tests/unit/Server/RouteError.test.ts`: 7 unit tests covering constructor, message format, `getStatus`, `getRawMsg`, `defaultReturn`, `asJson`
- `tests/unit/Server/RequestContext.test.ts`: 7 unit tests covering singleton lifecycle, `get`/`set` inside and outside async context, `runWithContext`
- `tests/unit/Db/Transformers.test.ts`: 33 unit tests for all four MariaDB column transformers (`ZeroPadding15`, `Bool`, `Decimal`, `Int`)
- `CLAUDE.md`: Added test commands (`npm test`, `npm run test:watch`), test directory structure, and note on `express-session` requirement in integration tests

---

## [1.0.21] - 2026-04-14

### Added
- `BruteForceProtection`: New `createBruteForceProtection(options?)` utility — configurable via `limit`, `windowMs`, `message`, usable as `parser` on any route
- `InfluxDbHelper`: Added `reset()` method to clear static connection state on service stop; properties `_connection` and `_options` are now nullable with guards in `getConnection()`, `getBucket()`, `_getWriter()`, `_getQuery()`
- `DefaultRoute`: `_defaultParser` protected property for applying middleware globally to all routes in an instance
- `DefaultRoute`: `parser` field now accepts `RequestHandler | RequestHandler[]` for middleware composition
- `HttpServer`: `_getCspDirectives()` protected method — developers can override the CSP policy per subclass
- `CLAUDE.md`: Project documentation for Claude Code

### Fixed
- `RedisClient`: `_isConnect` was never set to `true` — `connect()` returns `void`, not a boolean; removed incorrect `if` guard
- `CertificateHelper`: Now throws on unsupported key type instead of returning empty strings
- `Config`: Schema validation failures and missing schema now return `null` instead of passing through an unvalidated config
- `Logger`: Unhandled promise in `cleanLogfiles()` now caught with `.catch()`
- `DefaultRoute`: Replaced `(this._routes as any)[cMethod]()` with type-safe router calls; narrowed `method` parameter to `'get' | 'post'`
- `RequestContext`: Changed `Map<string, any>` to `Map<string, unknown>`
- `DBSaveListId` / `DBSaveListUnid`: Removed meaningless `extends any` constraints from generic type parameters

### Security
- `HttpServer`: Removed wildcard `*` from default CSP directives (`scriptSrc`, `styleSrc`, `fontSrc`)
- `HttpServer`: Rate limiter now applies only to `/json/` routes instead of globally; simplified `_limiterSkip` and `_limiterLimit`
- `BaseHttpServer`: Express error handler normalizes `any` error parameter to `Error` internally
- Example `Login` route: Demonstrates brute force protection via `parser` field

### Improved
- `BackendApp`: Added 10-second shutdown timeout via `Promise.race` to prevent hanging on exit
- `BaseHttpServer`: Replaced `fs.readFileSync` with async `fs.readFile` to avoid blocking the event loop
- `BaseHttpServer`: Documented `_getSessionStore()` override pattern for persistent session stores (e.g. Redis, PostgreSQL)
- `PluginManager`: Removed debug `console.log` from production code
- `Config`: Use `console.error` instead of `console.log` for validation errors
- `InfluxDBService`: Implemented `stop()` — calls `InfluxDbHelper.reset()` to clear connection state

### Dependencies
- Replaced deprecated peer dependency `mysql ^2.18.1` with `mysql2 ^3.0.0`

---

## [Unreleased / 1.0.21-pre] - 2026-01-20 to 2026-04-08

### Added
- `ZeroPaddingTransformer`: New MariaDB column transformer for zero-padded values
- `ServiceJobAbstract`: Abstract base class for scheduled jobs with `node-schedule` integration
- `ServiceManager`: Added `invokeService(name)` method to manually trigger a service
- `DBRepositoryBase`: New base class for DB repositories with shared CRUD logic
- `DateHelper`: New utility class with date formatting helpers
- `Config`: Added `_loadEnvFile()` method for loading `.env` files via dotenv

### Improved
- `MariaDB`: `reInit` and async support overhauled across `DBHelper`, `DBRepository`, `DBRepositoryBase`, `DBRepositoryUnid`; added setup hook for post-init logic
- `DBSaveList`: Overhauled callback signatures for `onFindAll`, `onGetId`, `onFillData` in both `DBSaveListId` and `DBSaveListUnid`
- `ServiceAbstract`: Simplified base class; moved job scheduling logic to `ServiceJobAbstract`
- `ServiceManager`: Improved dependency-aware stop order; added `ServiceRoute` update
- `ServiceRoute`: Exposed additional service status fields
- All application services (`HttpService`, `MariaDBService`, `RedisDBService`, `InfluxDBService`, `ChromaDBService`, `PluginService`): Updated to use revised `ServiceAbstract` interface
- `Session`: Updated session validation logic
- `dotenv`: Updated integration; env loading moved to `Config._loadEnvFile()`

### Fixed
- Wrong ID field name in DB entity classes
- Removed unused imports across multiple files

---

## [1.0.20] - 2025-11-19

### Added
- `ViteHttpServer`: New HTTP server variant with Vite integration for frontend development
- `SchemaRouteError`: New error class for route-level schema validation failures
- `VtsSchemaError` / `VtsSchemaValidate`: New VTS validation extensions
- Swagger UI: Support for request body documentation and multiple schemas per route
- `SwaggerUIRoute`: Added as a standalone exportable route
- `SharedStore`: New `IPCSharedStore` (inter-process) and `RedisSharedStore` (distributed) for cluster state coordination
- `BackendCluster`: New class for multi-process cluster support using Node.js `cluster` module
- `ACL` / `ACLRbac`: Role-based access control with `userRightList` support
- `ACLRight`: Access right definitions for route-level authorization
- `BoolTransformer`, `IntTransformer`, `DecimalTransformer`, `EncryptionTransformer`: New TypeORM column transformers
- `DBRepositoryBase`: Initial version with shared repository logic
- `createEntity()`: Added to `DBRepository` and `DBRepositoryUnid`
- `HttpUpload`: Chunked file upload support with progress tracking and assembly
- `HttpFileStream`: Helper class for streaming files from HTTP responses
- `PluginManager`: Full plugin system with dynamic loading, Merkle-tree hash verification, and CA validation
- `APlugin` / `APluginEvent`: Abstract base classes for plugin development
- `PluginInformation`: Plugin metadata type
- Provider system: `IProvider`, `IProviders`, `BaseProviders`, `AProviderOnLoadEvent`
- `HttpRouteProviders` / `IHttpRouteProvider`: Plugin-based HTTP route registration
- CLI tool (`figtree`): `-create-plugin-hash` flag for generating plugin Merkle hashes
- `ServiceManager`: Replaced `ServiceList`; added dependency graph, ordered start/stop, and `stopAll()`
- `ServiceRoute`: Default route exposing service status information
- `ServiceJobAbstract`: Initial version
- CSRF protection: Added `csurf` middleware to `BaseHttpServer`
- `RequestContext`: `AsyncLocalStorage`-based request context propagation
- `USHttpServer`: Unix domain socket support added to existing server

### Improved
- `DefaultRoute`: Full generic type support for headers, query, path, cookies, body, response, session; integrated ACL checks; improved error handling with `VtsSchemaError` and `RouteError`
- `DefaultRouteCheckUser`: Updated login check logic and ACL integration
- `HttpServer`: Improved rate limiter configuration
- `BaseHttpServer`: Added `_getSessionStore()` override point; improved TLS handling
- `Session`: Added `defaultInitSession()` and improved session validation
- `Config`: Updated generic config type support
- `BackendApp`: Refactored service registration; added `exitHook` for graceful shutdown
- Trust proxy configuration added to `HttpServer`
- Schemas moved to external repository `figtree-schemas`
- `vtseditor` added as external schema editor dependency

### Fixed
- Recursion bug in `DirHelper.mkdir()`
- Base HTTP server error handling corrected
- Removed TypeORM version pin that caused dependency conflicts

---

## [1.0.x] - 2025-04-15 to 2025-06-18

### Added
- `InfluxDbHelper`: InfluxDB time-series database client
- `RedisClient`: Redis cache and pub/sub client with channel subscription support
- `RedisChannel` / `RedisSubscribe`: Redis channel abstraction
- `CertificateHelper`: RSA/DSA key pair generation, self-signed certificate generation via `node-forge`
- `DBLoader` / `DBEntitiesLoader`: TypeORM entity and migration loader
- `HttpUpload`: Initial chunked upload implementation
- `BufferHelper`: Buffer utility functions
- `HttpServer`: Rate limiting, helmet security headers, session management, cookie parser, Swagger UI integration
- `BaseHttpServer`: Full HTTP/HTTPS server with TLS fallback to self-signed certificates, error handling middleware, public asset serving
- `USHttpServer`: Unix domain socket HTTP server variant
- `DefaultRoute`: Generic route class with schema validation for headers, query params, path params, cookies, body, and session
- `Logger`: Winston-based logging with daily file rotation and configurable log levels
- `Config` / `ConfigBackend`: JSON config loading with VTS schema validation and environment variable merging
- `BackendApp`: Abstract base class for backend applications with service lifecycle management
- `Args` / `Env`: Command-line argument parsing via VTS schema
- `ServiceAbstract` / `ServiceManager` (as `ServiceList`): Initial service lifecycle management
- `DirHelper` / `FileHelper`: File and directory utilities
- `PemHelper` / `PemObject`: PEM file parsing and validation
- `RawServer`: Low-level TCP socket server for custom protocols
- Example backend (`Example/`) as reference implementation
- Initial project structure, ESLint configuration, TypeScript setup

---

## [Initial] - 2024-02-07

- Initial commit