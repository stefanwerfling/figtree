# Cluster Support

FigTree's `BackendCluster` runs your `BackendApp` across multiple Node.js worker processes using the built-in `cluster` module. The master process forks workers, restarts them on crash, and propagates shutdown signals so each worker can drain cleanly.

## Quick start

The simplest entry point reads `config.json` and decides between cluster mode and single-process mode automatically:

```typescript
import { bootstrap } from 'figtree';
import { MyBackend } from './MyBackend.js';

await (await bootstrap(() => new MyBackend())).start();
```

With `cluster.enabled: true` in `config.json`, this forks workers; otherwise it runs single-process. Same entry point for both. See [Configuration](#configuration) below for the full schema.

`bootstrap()` resolves the config file in this order:
1. `options.configFile` if passed.
2. `--config=<path>` from the CLI.
3. `./config.json` in the current working directory.

`CLUSTER_*` environment variables (e.g. `CLUSTER_ENABLED=1`) are applied on top, so cluster mode can also be enabled via env vars alone — useful for container deployments without a config file.

An app that needs fixed roles (e.g. exactly one jobs worker) passes them to `bootstrap()`; `cluster.roles` from the config is then ignored with a warning. A function gets the effective cluster block, so `cluster.workers` can still size a role:

```typescript
await (await bootstrap(() => new MyBackend(), {
    roles: (cfg) => ({ http: cfg.workers ?? 2, jobs: 1 })
})).start();
```

If you prefer explicit setup (no config), instantiate `BackendCluster` directly:

```typescript
import { BackendCluster } from 'figtree';

const cluster = new BackendCluster({
    appFactory: () => new MyBackend()
});

await cluster.start();
```

By default, the cluster forks one worker per logical CPU.

## Options

```typescript
type BackendClusterOptions = {
    /** Backend factory — called once per worker. */
    appFactory: () => BackendApp<any, any>;

    /**
     * Number of workers when no roles are configured. Defaults to os.cpus().length.
     * Ignored when `roles` is set.
     */
    workers?: number;

    /**
     * Time to wait for workers to exit gracefully before SIGKILL (ms).
     * Should be larger than the worker's own shutdown timeout. Default 15000.
     */
    shutdownTimeoutMs?: number;

    /**
     * Signals that trigger a graceful cluster shutdown.
     * Default: ['SIGTERM', 'SIGINT'].
     */
    shutdownSignals?: NodeJS.Signals[];

    /** Respawn / circuit-breaker behavior for crashed workers. */
    respawn?: {
        /**
         * Backoff sequence in ms; index = number of recent crashes - 1.
         * The last value is reused once the index exceeds the array length.
         * Default: [0, 1000, 5000, 15000, 30000]
         * (1st crash → instant, 2nd → 1s, 3rd → 5s, ...).
         */
        backoffMs?: number[];

        /**
         * If more than maxPerWindow crashes happen within windowMs,
         * halt the cluster (process.exit(1)). Default 5.
         */
        maxPerWindow?: number;

        /** Window for the circuit breaker in ms. Default 60_000. */
        windowMs?: number;
    };

    /**
     * Worker roles. Each key is a role name, the value is the number of workers
     * for that role. The total worker count equals the sum of all values.
     */
    roles?: Record<string, number>;

    /**
     * Start the master side of the IPCSharedStore before forking. Default true;
     * set false when the workers share state through Redis only. `bootstrap()`
     * sets it from `cluster.sharedStore.type`.
     */
    ipcSharedStore?: boolean;
};
```

## Lifecycle

### Startup

1. The master starts the master side of the `IPCSharedStore` (`IPCSharedStore.startPrimary()`, unless `ipcSharedStore: false`) and forks `workers` child processes.
2. Each worker calls `appFactory()` and `await app.start()`.
3. Inside the worker, `BackendApp.start()` registers an `async-exit-hook` that calls `ServiceManager.stopAll()` with a 10-second timeout when the process receives `SIGTERM` / `SIGINT` / `beforeExit`.

### Crash respawn

If a worker exits unexpectedly, the master schedules a respawn after a progressive backoff delay. This happens only **outside** of shutdown — once a shutdown signal has been received, exited workers are not replaced.

#### Backoff

The default backoff sequence is `[0, 1000, 5000, 15000, 30000]` ms — the first crash respawns instantly, the second after 1 second, the third after 5 seconds, and so on. Once the crash counter exceeds the array length, the last value is reused.

```typescript
new BackendCluster({
    appFactory: () => new MyBackend(),
    respawn: {
        backoffMs: [0, 500, 2000, 10_000]
    }
});
```

#### Circuit breaker

To prevent a tight respawn loop on persistent boot failures (misconfiguration, missing dependency, broken migration), the master tracks crashes across a rolling window. If too many happen in that window, the cluster halts:

- `respawn.windowMs` — rolling window length, default `60_000` (60 seconds).
- `respawn.maxPerWindow` — maximum crashes allowed in the window before halting, default `5`.

When the breaker trips:

```
BackendCluster: circuit breaker tripped — 6 crashes within 60000ms. Halting cluster.
```

The master sets `_shuttingDown` and calls `process.exit(1)`. A process supervisor (systemd, PM2, Kubernetes, Docker `restart: on-failure`) is expected to restart the whole cluster after that.

#### Counter window

Old crash timestamps are pruned automatically on every exit event, so a single transient crash does not accumulate forever. After a quiet period of `windowMs` the next crash is treated as the 1st again (instant respawn).

### Graceful shutdown

When the master process receives one of the configured `shutdownSignals` (default: `SIGTERM`, `SIGINT`):

1. The master sets an internal `_shuttingDown` flag — `cluster.on('exit')` no longer respawns workers.
2. The master sends `SIGTERM` to every live worker.
3. Each worker's `async-exit-hook` triggers `ServiceManager.stopAll()`, which stops services in reverse dependency order: HTTP server drains in-flight requests, DB connections close, plugins disable, etc.
4. The master collects all worker `exit` events into a `Promise.race` against `shutdownTimeoutMs`.
5. Any worker still alive after the timeout receives `SIGKILL`.
6. The master calls `process.exit(0)`.

```
                  ┌────────────────────┐
SIGTERM ────────► │ Master             │
                  │ - stop respawn     │
                  │ - SIGTERM workers  │
                  └─────────┬──────────┘
                            │
              ┌─────────────┼─────────────┐
              ▼             ▼             ▼
      ┌────────────┐ ┌────────────┐ ┌────────────┐
      │ Worker 1   │ │ Worker 2   │ │ Worker N   │
      │ exitHook   │ │ exitHook   │ │ exitHook   │
      │ stopAll()  │ │ stopAll()  │ │ stopAll()  │
      │ exit(0)    │ │ exit(0)    │ │ exit(0)    │
      └────────────┘ └────────────┘ └────────────┘
              │             │             │
              └─────────────┼─────────────┘
                            ▼
                  ┌────────────────────┐
                  │ Master exits       │
                  │ (or SIGKILL after  │
                  │  shutdownTimeoutMs)│
                  └────────────────────┘
```

### Timeout sizing

Set `shutdownTimeoutMs` larger than the worker-side timeout (10s by default in `BackendApp.start()`). The worker should always be the first to terminate gracefully — the master only acts as a watchdog.

```typescript
new BackendCluster({
    appFactory: () => new MyBackend(),
    shutdownTimeoutMs: 20_000   // give workers up to 20s to drain
});
```

## Worker roles

Workers can be assigned logical roles, propagated via the `WORKER_ROLE` env variable. Roles let you split your workload — e.g. four HTTP workers handle requests while one cron worker runs scheduled jobs.

### Configuration

```typescript
new BackendCluster({
    appFactory: () => new MyBackend(),
    roles: {
        http: 4,
        cron: 1
    }
});
```

When `roles` is set, the `workers` option is ignored. The total worker count equals the sum of all role counts (`5` in the example above). Each worker is started with `WORKER_ROLE=<role>` in its environment.

### Filtering services by role

Pass a list of allowed roles as the second argument to `ServiceManager.add()`:

```typescript
protected override async _initServices(): Promise<void> {
    // every worker runs these (no role filter)
    this._serviceManager.add(new MariaDBService());
    this._serviceManager.add(new RedisDBService());

    // only http workers
    this._serviceManager.add(new HttpService(), ['http']);

    // only the cron worker
    this._serviceManager.add(new MyReportJob(), ['cron']);

    // multi-role: http and cron both register this
    this._serviceManager.add(new HealthCheckService(), ['http', 'cron']);
}
```

The same rule is available as `BackendCluster.matchesRole(roles)` (used by `ClusterRpc`): no roles or no `WORKER_ROLE` match everything.

The service is silently skipped when the current `WORKER_ROLE` doesn't match the filter. In single-process mode (no `BackendCluster`), the filter is inactive — every service runs. This means you can develop without thinking about roles.

### Helpers

```typescript
BackendCluster.getWorkerRole();   // 'http' | 'cron' | ... | 'default'
BackendCluster.getWorkerId();     // '<hostname>:<pid>'
```

`getWorkerRole()` returns `'default'` when `WORKER_ROLE` is not set (single-process mode or a `BackendCluster` started without roles). `getWorkerId()` always returns a `<hostname>:<pid>` string — stable across cluster and single-process modes — and is used as the unique identity in cluster-wide registries (see roadmap).

### Crash respawn preserves roles

When a worker dies, the master remembers its role and respawns a new worker with the **same** role. A cron worker stays a cron worker; an http worker stays an http worker. Without this, a crash could turn your only cron worker into another http worker.

### What is NOT shared

Each worker is its own Node.js process with its own memory. The `ServiceManager` of an http worker does not see the services of the cron worker. To see "what is running across the entire cluster", you need the cluster registry (see below).

## Cluster architecture

For features that span workers — cluster-wide service visibility, cross-host scaling, leader election — FigTree builds layered abstractions on top of `BackendCluster`. The current state and the roadmap:

```
┌─────────────────────────────────────────────────────────┐
│ Layer 6: ClusterLeader (✓ available)                    │
│          exactly-once leadership across the cluster     │
├─────────────────────────────────────────────────────────┤
│ Layer 5: ServiceRoute cluster view (✓ available)        │
│          GET /v1/service/status/cluster                 │
├─────────────────────────────────────────────────────────┤
│ Layer 4: Worker registry — ServiceManager publishes     │
│          itself (✓ available)                           │
├─────────────────────────────────────────────────────────┤
│ Layer 3.5: ClusterRegistry / ClusterPublishable         │
│            (✓ available — pattern for any class to      │
│             share its state across the cluster)         │
├─────────────────────────────────────────────────────────┤
│ Layer 3: SharedStore Pub/Sub (✓ available)              │
│          publish() / subscribe()                        │
├─────────────────────────────────────────────────────────┤
│ Layer 2: SharedStore KV + TTL + leases (✓ available)    │
│          IPCSharedStore + RedisSharedStore              │
├─────────────────────────────────────────────────────────┤
│ Layer 1: Worker identity + roles (✓ available)          │
│          WORKER_ID, WORKER_ROLE                         │
└─────────────────────────────────────────────────────────┘
```

The layered model means: with `RedisSharedStore` configured to a single shared Redis instance, every worker on every host sees the same state. A reverse proxy distributing requests across hosts changes nothing — whichever worker handles a request can read and write the cluster-wide state.

The `ClusterRegistry` (Layer 3.5) is the generic abstraction for "this class wants to publish its state cluster-wide". Any class implementing the `ClusterPublishable` interface (a `getNamespace()` and `serialize()` pair) is automatically picked up by the registry's heartbeat and becomes queryable cluster-wide. See the [Cluster registry](#cluster-registry) section below.

## Cluster registry

`ClusterRegistry` is the generic abstraction for sharing class state cluster-wide. It builds on top of the `SharedStore` KV (TTL) and removes the boilerplate of designing key schemes, heartbeating, and cleanup yourself.

### When to use it

- A class has state you want to inspect across all workers and hosts (queue depths, cache sizes, in-flight job counters, custom service info).
- A frontend or admin endpoint needs an aggregated view (`{host1:1234: ..., host2:5678: ...}`).
- You don't want to write Redis keys / heartbeats / TTL handling yourself.

### How it works

1. Your class implements `ClusterPublishable` — two methods: `getNamespace()` (a stable string) and `serialize()` (sync or async, JSON-serializable result).
2. You register it with `ClusterRegistry`.
3. The registry runs a heartbeat (default every 10s); on each tick it calls `serialize()` on every registered item and writes the result to the underlying `SharedStore` under the key `cluster:<namespace>:<workerId>` with a TTL (default 30s, i.e. 3× heartbeat).
4. When a worker dies, its entries naturally expire from the store.
5. Any worker can query `queryAll(namespace)` and get a `Record<workerId, T>` of every live entry across the cluster.

### Setup

```typescript
import {
    ClusterRegistry,
    IPCSharedStore,        // or RedisSharedStore for multi-host
} from 'figtree';

const store = new IPCSharedStore();
await store.init();

ClusterRegistry.initialize(store, {
    heartbeatMs: 10_000,   // optional, default 10s
    ttlMs: 30_000          // optional, default 30s (must be > heartbeatMs)
});

await ClusterRegistry.getInstance().start();
```

For multi-host scaling, use `RedisSharedStore` instead of `IPCSharedStore`. Same registry API, same publishables, no other changes needed.

### A custom publishable

```typescript
import {ClusterPublishable, ClusterRegistry} from 'figtree';

class JobQueue implements ClusterPublishable {

    private _queue: Job[] = [];
    private _processed = 0;

    public getNamespace(): string {
        return 'job-queue';
    }

    public serialize(): unknown {
        return {
            depth: this._queue.length,
            processed: this._processed
        };
    }
}

const queue = new JobQueue();
ClusterRegistry.getInstance().register(queue);
```

### Querying

```typescript
type QueueInfo = { depth: number; processed: number; };

// All workers across the cluster
const all = await ClusterRegistry.getInstance().queryAll<QueueInfo>('job-queue');
// → { 'host1:1234': {depth: 5, processed: 100},
//     'host2:5678': {depth: 12, processed: 87} }

// Just this worker's own snapshot
const own = await ClusterRegistry.getInstance().queryOwn<QueueInfo>('job-queue');
// → { depth: 5, processed: 100 }  or null
```

### Lifecycle

- `start()` — begin heartbeating. Runs an immediate first tick so entries are visible without waiting one full interval.
- `stop()` — clear the timer and remove this worker's entries from the store. Call from your service shutdown or `BackendApp` exit hook.
- `unregister(item)` — stop publishing one item; immediately removes its entry from the store.

### Async serialize

`serialize()` may be async. The registry awaits it on every tick. Errors thrown (sync) or rejected (async) are logged but do not interrupt other items' ticks.

```typescript
class CacheStats implements ClusterPublishable {
    public getNamespace(): string { return 'cache-stats'; }

    public async serialize(): Promise<{ entries: number; bytes: number; }> {
        return {
            entries: await this._cache.count(),
            bytes: await this._cache.size()
        };
    }
}
```

### Caveats

- **Heartbeat cost.** Each tick serializes every registered item and does one `set` per item. Keep `serialize()` cheap; if it's expensive, increase `heartbeatMs`.
- **Eventually consistent.** Reads via `queryAll` reflect state up to the last heartbeat. A sub-second view is not the goal; for that, layer Pub/Sub on top.
- **TTL is honored only by Redis.** `IPCSharedStore` simulates TTL with `setTimeout`; that's enough for keeping the in-memory map clean. Cross-process freshness is implicit because IPC dies with the cluster.
- **Two `ClusterPublishable` instances must not share a namespace** within the same worker — the second would overwrite the first on every tick.

### Built-in: ServiceManager

`ServiceManager` implements `ClusterPublishable` out of the box (namespace `'service-manager'`, payload = `getInfoList()`). When you initialize the `ClusterRegistry` singleton in `_initServices()`, `BackendApp` automatically:

1. Registers the local `ServiceManager` with the registry.
2. Starts the registry **after** all services are up so the first heartbeat reports a meaningful state.
3. Stops the registry on shutdown **before** stopping services so this worker's entries are removed cleanly.

```typescript
protected override async _initServices(): Promise<void> {
    const store = new RedisSharedStore(redisClient, 'myapp');
    await store.init();

    ClusterRegistry.initialize(store);   // BackendApp picks this up

    this._serviceManager.add(new MariaDBService());
    this._serviceManager.add(new HttpService(), ['http']);
    this._serviceManager.add(new MyCronJob(), ['cron']);
}
```

That's all. From any worker you can now query the cluster-wide service state:

```typescript
const all = await ClusterRegistry.getInstance()
    .queryAll<ServiceInfoEntry[]>('service-manager');
// → { 'host1:1234': [...services on http worker...],
//     'host1:1235': [...services on cron worker...],
//     'host2:9876': [...services on http worker on other host...] }
```

### HTTP endpoint: cluster status

`ServiceRoute` exposes a cluster-wide aggregation endpoint:

```
GET /v1/service/status/cluster
```

Response:

```json
{
    "statusCode": "200",
    "workers": {
        "host1:1234": [ /* ServiceInfoEntry[] */ ],
        "host2:5678": [ /* ServiceInfoEntry[] */ ]
    }
}
```

If `ClusterRegistry` is not initialized, the endpoint falls back to a local-only view (the calling worker's services keyed under its own `workerId`) and returns an explanatory `msg`. This way the endpoint stays useful in single-process setups.

ACL: by default the same right as `/v1/service/status`; override with `accessRights.clusterStatus` on the `ServiceRoute` constructor if you need a different rule.

## Cron jobs

`ServiceJobAbstract` jobs are coordinated through a `ClusterJobCoordinator` — the bridge between the scheduler and the cluster. Jobs only talk to the coordinator; it hides leases, hosts and the store backend.

```
ServiceJobAbstract ──tick──▶ ClusterJobCoordinator ──▶ SharedStore (IPC | Redis)
   (no cluster: runs          • per-job lease            • cron:lock:<name>   (lease)
    directly, as before)      • clock-skew check         • cron:state:<name>  (last run / running on)
                              • job state
```

`BackendApp.start()` initializes the coordinator on the `ClusterRegistry` store **before** `startAll()`, so the first tick is already exclusive. To use your own instance, call `ClusterJobCoordinator.initialize(store, options)` in `_initServices()`.

### How a run works

1. The tick fires on every worker that has the job (role filter still applies).
2. Each tries to acquire the lease `cron:lock:<name>` (TTL `_clusterLockTtlMs`, default 60 s). One wins, the others skip (`getSkipCount()`).
3. While `_execute()` runs, the winner renews the lease every ttl/3 — runs longer than the TTL are fine.
4. After the run the lease is released, but not before `_clusterLockMinHoldMs` (default 5 s) since the start. This absorbs clock skew: a host whose clock lags fires the same tick a bit later and must still find the lock taken.
5. Success / error, duration and worker are written to `cron:state:<name>`.

Because the lock is per job (not per tick), it also prevents overlap: if a run takes longer than the cron period, the next tick is skipped — on other hosts and on the same worker.

### Options (protected fields on the job)

| Field | Default | Meaning |
|---|---|---|
| `_clusterExclusive` | `true` | `false` → no lock, runs on every worker (process-local work, e.g. cache sweep) |
| `_clusterLockTtlMs` | `60_000` | Lease TTL; decides how fast a crashed host's lock expires |
| `_clusterLockMinHoldMs` | `5_000` | Minimum lock hold after the start; capped at half the cron period and at half the TTL |

Coordinator options (`ClusterJobCoordinator.initialize(store, {...})`): `skewWarnMs` (default 2000), `skewCheckIntervalMs` (default 10 min, `0` disables), `workerId`.

### Cluster job view

`GET /v1/service/jobs/cluster` (`ServiceRoute`, ACL `clusterStatus ?? status`) — or `ClusterJobCoordinator.getInstance().getClusterJobs()`:

```jsonc
{
  "statusCode": "ok",
  "scope": "cluster",                    // "cluster" (Redis) | "host" (IPC) | "custom" | "local" (no cluster)
  "jobs": [{
    "name": "report",
    "workers": {                         // every worker that has the job (role filter)
      "host1:1234": { "cron": "*/5 * * * *", "exclusive": true, "nextRun": "…",
                      "runCount": 3, "skipCount": 9, "failCount": 0, "running": false },
      "host2:5678": { … }
    },
    "state": { "runningOn": null, "runningSince": null, "lastRunBy": "host2:5678",
               "lastRunAt": "…", "lastResult": "success", "lastError": null, "lastDurationMs": 812 },
    "locked": false,                     // lock held (running, or within min-hold)
    "stale": false                       // runningOn set but lock gone → holder died mid-run
  }]
}
```

- `workers` comes from the `ClusterRegistry` (namespace `cron-jobs`, published by each worker's coordinator) and lags up to one heartbeat (default 10 s) for *other* workers; the answering worker's own entry is live.
- `state` and `locked` are read directly from the store — always live.

### Invoke

`POST /v1/service/invoke` → `ServiceManager.invokeService(name)`. With a coordinator, a cluster-exclusive job — or a job not registered on the answering worker at all — is invoked **cluster-wide** via Pub/Sub (`cron:invoke`):

1. Every worker that has the job calls `runManually()`, which goes through the same lock as a scheduled tick.
2. The worker that gets the lock answers `started`; the others answer `busy` (or nothing if they do not have the job).
3. `invoke()` resolves on the first `started`, as soon as all known holders answered, or after `invokeTimeoutMs` (default 3 s).

| Result | HTTP response |
|---|---|
| started | `200`, `msg: "started on <worker>"` (the run continues in the background) |
| busy | error `Service <name> is already running on <worker>` |
| no holder answered | error `Service not found: <name>` (also when the job is stopped everywhere) |

Non-exclusive jobs start on **every** worker that has them. Without a coordinator the old local behavior applies.

### Guarantees and limits

- **IPC** → exclusive per host. **Redis** → exclusive across all hosts. The scope is logged at startup; with IPC on several hosts there is *no* cross-host coordination (IPC cannot see other hosts) — use Redis.
- **Store unreachable** → the tick is skipped (logged as warning). A missed run is preferred over a double run.
- **Host dies mid-run** → the lease expires after the TTL; the next tick runs on another host. The interrupted run is **not** retried — make jobs idempotent / resumable if that matters.
- **Lock lost while running** (e.g. a long GC pause beyond the TTL) → logged as warning; the running job is not aborted, so another worker may start the next tick meanwhile.
- **Clock skew** → measured against Redis `TIME` at startup and every 10 min; > 2 s is logged. Keep hosts NTP-synced; the min-hold time must exceed the expected skew.
- **Behavior change**: several cron workers used to run every tick each. With a cluster store each tick now runs once — set `_clusterExclusive = false` to keep the old behavior for a job.

## Leader election

Worker roles solve "run exactly one of these per host". For "run exactly one of these across the entire cluster" — even when multiple hosts are involved — use `ClusterLeader`.

Typical use: one worker must permanently own something — a stream consumer, a migration runner, a single external connection. **Cron jobs do not need a leader**: they are coordinated per run by the `ClusterJobCoordinator` (see [Cron jobs](#cron-jobs)), which has no failover gap and spreads jobs over the hosts.

### Quick start

```typescript
import { ClusterLeader, RedisSharedStore } from 'figtree';

const store = new RedisSharedStore(redisClient, 'myapp');
await store.init();

const leader = new ClusterLeader(store, { name: 'cron-master' });

leader.onLeaderElected(async () => {
    Logger.getLogger().info('I am the cron leader — starting jobs');
    await myCronJob.start();
});

leader.onLeaderLost(async () => {
    Logger.getLogger().warn('Lost leadership — pausing jobs');
    await myCronJob.stop();
});

await leader.start();
// ... at shutdown:
await leader.stop();
```

### How it works

`ClusterLeader` is a thin lifecycle layer on top of a `ClusterLease`:

1. `start()` calls `lease.acquire()`. If successful, fires `onLeaderElected`.
2. While leader, the lease is renewed every `renewMs` (default `ttlMs / 3`) — well before it could expire.
3. If a renewal fails (process was paused too long, network split, etc.), `onLeaderLost` fires and the worker enters retry mode.
4. While not the leader, `acquire()` is retried every `retryMs` (default 5s).
5. `stop()` releases the lease cleanly so other workers don't have to wait for the TTL to expire.

### Options

```typescript
new ClusterLeader(store, {
    name: 'cron-master',     // unique cluster-wide identifier for this leadership
    ttlMs: 15_000,           // lease TTL, default 15s
    renewMs: 5_000,          // renew interval — should be ttlMs/3 or less
    retryMs: 5_000           // retry interval when not leader
});
```

### Atomicity

The underlying `ClusterLease` uses atomic primitives: Redis `SET NX PX` for acquire, and tiny server-side Lua scripts for compare-and-set (renew) and compare-and-delete (release). `IPCSharedStore` does the same in the master process — single-threaded JS already guarantees the atomicity. There is no race window where two workers can think they are both the leader at the same moment.

### Caveats

- **`ttlMs` vs renewal frequency.** Pick `renewMs` ≪ `ttlMs`. The default `ttlMs / 3` means we get 3 attempts per TTL — robust against a single network blip.
- **Process pauses.** If a leader's event loop is blocked for longer than `ttlMs`, the lease expires and another worker takes over. The original leader's next renewal will fail; `onLeaderLost` fires. Guarantees **at-most-one** leader at any time; failover is on the order of `ttlMs`.
- **No fencing token.** If you need a fencing token (e.g. to reject writes from a leader that just lost the lease), embed it in the value yourself and check on every operation. Not built in.
- **Use Redis for multi-host.** `IPCSharedStore` only knows about workers on its host. For cluster-wide leadership across hosts, use `RedisSharedStore`.

### Lower-level: `ClusterLease`

If you need direct control over acquire / renew / release without the auto-loop, use the lease primitive returned by `store.createLease(name, options)`:

```typescript
const lease = store.createLease('my-resource', { ttlMs: 30_000 });

if (await lease.acquire()) {
    try {
        // do work that requires exclusive cluster-wide access
    } finally {
        await lease.release();
    }
}
```

`ClusterLease` is also useful as a building block for distributed locks, idempotency guards, or one-shot migrations.

### Mutual exclusion: `ClusterMutex`

`ClusterMutex` wraps the usual lease loop: wait until the lease is free, renew it every `ttlMs / 3` while the function runs, release it afterwards (also on error).

```typescript
import { ClusterMutex } from 'figtree';

// with an explicit store
await new ClusterMutex(store, 'app:compaction', { ttlMs: 30_000 }).run(async() => compact());

// cluster store if one is set up, otherwise the function simply runs
await ClusterMutex.runIfCluster('app:compaction', async() => compact(), { maxWaitMs: 60_000 });
```

| Option | Default | Description |
|---|---|---|
| `ttlMs` | `30000` | Lease TTL; a crashed holder blocks the others for at most this long. |
| `retryMs` | `100` | Pause between acquire attempts while another holder is active. |
| `maxWaitMs` | `0` | Reject after waiting this long; `0` waits without limit. |

Every call takes its own lease, so two calls in the same process exclude each other too. A lease lost during the run (event loop blocked longer than `ttlMs`) is logged; the function is not aborted.

### Database migrations

With a cluster store set up, `MariaDBService.start()` connects, runs the migrations and the setup hooks under `ClusterMutex` `figtree:db-setup:<service name>`. Exactly one worker migrates at a time; the others wait and then find nothing pending, so every worker can keep `migrationsRun: true` and `once` hooks run exactly once. Options: `clusterLock` (default `true`) and `clusterLockMaxWaitMs` (default 30 minutes).

## Sharing state between workers

Workers do **not** share memory. To coordinate state across workers, use one of the `SharedStore` implementations.

### Key/value

#### IPC (single host)

```typescript
import { IPCSharedStore } from 'figtree';

const store = new IPCSharedStore();
await store.init();

// from any worker
await store.set('user:42', { name: 'Alice' });
const user = await store.get<{ name: string }>('user:42');
```

The master process holds the actual `Map`; workers communicate via Node's IPC channel. Suitable for single-host clusters.

`BackendCluster` starts the master side for you (`IPCSharedStore.startPrimary()`, idempotent — a second `init()` in the master does not register a second listener). Without it the workers would get no answers: every worker request therefore rejects after `requestTimeoutMs` (default 10 s, `new IPCSharedStore({ requestTimeoutMs })`) instead of hanging forever.

#### Redis (distributed)

```typescript
import { RedisSharedStore, RedisClient } from 'figtree';

const store = new RedisSharedStore(RedisClient.getInstance(), 'myapp');
await store.init();

await store.set('user:42', { name: 'Alice' });
```

Use this when running multiple `BackendCluster` instances across multiple hosts.

`clear()` only removes keys of the store's own namespace. With an empty namespace it throws instead of flushing the whole Redis database — call `RedisClient.clearAll()` explicitly if you really want that.

The Redis-backed behavior (KV, counters, Pub/Sub, leases, leader election, shared sessions/limits) is covered by integration tests in `tests/integration/Redis/` — run them with `npm run test:redis` (needs Docker).

#### Atomic counters

`get()` + `set()` is a read-modify-write and loses hits under concurrency. For counters use the atomic fixed-window API:

```typescript
const { count, resetAt } = await store.increment('rl:login:1.2.3.4', 60_000);
// first call → count 1, key expires 60s later; later calls count up without extending the window

await store.decrement('rl:login:1.2.3.4'); // floor 0, keeps the TTL
```

- **`IPCSharedStore`**: serialized in the master process.
- **`RedisSharedStore`**: one Lua script (`INCR`, then `PEXPIRE` on the first hit or a key without TTL).

This is what the cluster-wide rate limiters use (see [Sessions and rate limits](#sessions-and-rate-limits)).

### Pub/Sub

Both `SharedStore` implementations support fan-out messaging through `publish()` / `subscribe()`. Messages are JSON-encoded and delivered to every subscriber in the cluster — including subscribers on the same process that published the message.

```typescript
const store = new IPCSharedStore();   // or new RedisSharedStore(...)
await store.init();

await store.subscribe<{ userId: string }>('user.updated', (msg) => {
    console.log('user updated:', msg.userId);
});

// From any worker (or any host with RedisSharedStore):
await store.publish('user.updated', { userId: '42' });
```

#### How it works

- **`IPCSharedStore`**: the master is the broker. A worker that calls `publish()` sends an IPC message to the master, which fans out to every live worker (including the publisher) and to its own local subscribers. Channels live in memory; nothing is persisted.
- **`RedisSharedStore`**: uses native Redis Pub/Sub. The first `subscribe()` on a channel lazy-creates a dedicated subscriber connection (Redis requires a separate connection because a subscribed connection cannot issue regular commands). Channel names are namespaced with the same prefix as KV keys (`<namespace>:<channel>`).

#### Multiple subscribers per channel

Subscribing the same channel from multiple call sites is supported — each callback fires independently.

```typescript
await store.subscribe('cache.invalidate', refreshUserCache);
await store.subscribe('cache.invalidate', refreshOrderCache);

await store.unsubscribe('cache.invalidate', refreshUserCache);  // remove just one
await store.unsubscribe('cache.invalidate');                    // remove all
```

#### Errors

A subscriber callback that throws (sync) or rejects (async) does not affect sibling callbacks — the error is logged and the next subscriber still fires.

#### Caveats

- **Order is best-effort.** With Redis Pub/Sub there is no global ordering guarantee across workers; if you need ordering, embed a sequence number in the payload.
- **At-most-once delivery.** A subscriber that is offline when a message is published will not receive it. For durable delivery, write to a Redis stream or a database table instead.

### Events: `ClusterEvents`

`ClusterEvents` is a thin layer over the cluster store's Pub/Sub that also works without a cluster: then `emit()` calls the handlers of this process directly. Code that invalidates caches or syncs settings therefore needs no mode switch.

```typescript
import { ClusterEvents } from 'figtree';

await ClusterEvents.on('settings', (msg) => settings.apply(msg));   // any time, e.g. in _initServices()
ClusterEvents.emitSafe('settings', { key: 'theme', value: 'dark' });   // every worker, this one included
```

Channels are stored as `ev:<channel>`. `BackendApp.start()` calls `ClusterEvents.start()` right after `_initServices()`, which attaches the registered channels to the store; later `on()` calls are attached at once. `emitSafe()` logs instead of throwing, a failing handler does not stop the others, `off()` removes one handler.

### Calls with an answer: `ClusterRpc`

```typescript
import { ClusterRpc } from 'figtree';

// on every worker (the role decides who answers)
await ClusterRpc.expose('storage.gc', async(args) => gc.run(args), { roles: ['jobs'] });

// anywhere: runs directly on a jobs worker / single process, otherwise sent to the jobs worker
const result = await ClusterRpc.call('storage.gc', { dryRun: true }, 60_000);

// every worker answers, answers arriving within 300 ms are collected
await ClusterRpc.exposeAll('metrics', async() => localMetrics());
const all = await ClusterRpc.gather('metrics');
```

- `call()` rejects after the timeout (default 10 s) and passes the error message of the answering worker on.
- Without roles every worker answers and the first answer wins; a call that changes state should name a role with exactly one worker.
- Arguments and results must be JSON. Built on `ClusterEvents` (channels `rpc:<name>`, `gather:<name>`, `rpc-reply`).

### Metrics: `MetricRegistry`

Prometheus metrics (text format 0.0.4): `MetricCounter`, `MetricGauge`, `MetricHistogram` in a `MetricRegistry`. In a cluster `render()` sums up counters and histograms of every worker (`ClusterRpc.gather`); gauges are the values of the rendering worker, set them in a collector.

```typescript
import { MetricCounter, MetricGauge, MetricRegistry } from 'figtree';

const metrics = new MetricRegistry('app');
const requests = metrics.add(new MetricCounter('app_http_requests_total', 'HTTP requests'));
const rss = metrics.add(new MetricGauge('app_memory_bytes', 'RSS'));

metrics.onCollect(() => rss.set(process.memoryUsage().rss));
await metrics.enableCluster();   // on every worker

requests.inc({ method: 'GET' });
res.type('text/plain; version=0.0.4').send(await metrics.render());
```

### Counters per key: `ClusterWindowCounter`

A fixed-window counter per key (window starts with the first hit) on `SharedStore.increment()`, e.g. failed sign-ins per user name. A client gets no extra tries by landing on another worker; without a cluster it counts in memory.

```typescript
const failures = new ClusterWindowCounter('auth-fail:', 15 * 60_000);

if (await failures.count(username) >= 5) { return blocked(); }
if (!passwordOk) { await failures.add(username); } else { await failures.reset(username); }
```
- **No replay.** Pub/Sub does not retain history.

### Work queue: `ClusterQueue`

A work queue with **at-least-once** delivery: every message is handled by one consumer; a message whose consumer died
is delivered again. `RedisClusterQueue` uses Redis Streams with a consumer group (Redis >= 6.2), so all workers and
hosts on the same Redis share the queue. `MemoryClusterQueue` has the same semantics inside one process (tests, no
cluster). There is no IPC variant: a single-host cluster that needs a shared queue uses Redis.

```typescript
import { RedisClient, RedisClusterQueue } from 'figtree';

const queue = new RedisClusterQueue(RedisClient.getInstance(), 'mail', { maxAttempts: 5, visibilityMs: 30_000 });

await queue.enqueue({ to: 'a@example.com' });
await queue.enqueue({ to: 'b@example.com' }, { delayMs: 60_000 });   // not before one minute
await queue.enqueue({ to: 'c@example.com' }, { priority: 1 });       // high lane, read first

const consumer = await queue.consume(async(message) => {
    await sendMail(message.payload);     // resolve = ack, throw = retry with backoff
}, { concurrency: 4 });

await consumer.stop();                   // stops reading, waits for running handlers
```

| Option | Default | Description |
|---|---|---|
| `maxAttempts` | `5` | Deliveries before the message goes to the dead letters (handler failures and redeliveries after a crash count). |
| `retryDelayMs` / `retryBackoff` / `maxRetryDelayMs` | `1000` / `2` / `60000` | Delay before a retry: `retryDelayMs * retryBackoff^(attempt - 1)`, capped. |
| `visibilityMs` | `30000` | A message not renewed for this long is taken over by another consumer. Running handlers renew every `visibilityMs / 3`. |
| `maxDeadLetters` | `10000` | Dead letters kept (oldest dropped). |
| `namespace` / `group` | `figtree` / `workers` | Redis only: key prefix and consumer group. |

`consume()` options: `concurrency` (default 1), `name` (consumer name, default host-pid-random) and `blockMs`
(Redis: one blocking read, default 500 ms — it also bounds how late a delayed message can be). `stats()` returns
`{ready, delayed, pending, dead}`; `deadLetters()` lists dead letters, `requeueDead(ids?)` puts them back, `purge()`
removes everything.

How it works (Redis): keys `<namespace>:queue:{<name>}:h` / `:n` (streams of the two lanes, acknowledged entries are
deleted), `:delayed` (sorted set of delayed messages and retries, scored with the **Redis clock** — no clock skew
between hosts) and `:dead` (capped stream). Ack, retry and dead-letter moves are one Lua script each; the hash tag
keeps them on one slot in Redis Cluster. Every consumer reads with its own blocking connection
(`RedisClient.duplicate()`), moves due delayed messages into the lanes and claims messages of consumers that stopped
renewing (`XAUTOCLAIM`).

Guarantees and limits: delivery is at least once — a handler that runs longer than `visibilityMs` while its event
loop is blocked (no renewal) can run twice, so handlers must be idempotent or guard the work item themselves
(e.g. with a `ClusterLease`). Order is FIFO per lane for one consumer with concurrency 1, otherwise not guaranteed.

## Sessions and rate limits

The HTTP layer picks up the cluster SharedStore automatically (resolved via `getClusterSharedStore()`, i.e. the store behind the `ClusterRegistry` singleton):

| What | Class | Key prefix | Without cluster |
|---|---|---|---|
| express-session | `SharedStoreSessionStore` | `sess:` | `MemoryStore` |
| `HttpServer` limiter (`_limiterPaths()`, default `/json/`) | `SharedStoreRateLimitStore` | `rl:http:` | in-memory |
| `createBruteForceProtection({ name })` | `SharedStoreRateLimitStore` | `rl:bf:<name>:` | in-memory |

With IPC this is shared per host; with Redis across all hosts — sticky sessions at the reverse proxy are no longer required, and a client cannot bypass a limit by landing on another worker.

### Session store

- Selected once in `BaseHttpServer._getSessionStore()` when the server is set up, so `setupClusterRegistryFromConfig()` must run **before** the `HttpService` is added. If `cluster.enabled` is true but no store exists at that point, a warning is logged and `MemoryStore` is used.
- TTL per session: `cookie.expires` → `cookie.maxAge` → 1 day. An already-expired session is deleted instead of written.
- Sessions are stored as a JSON clone, never by reference.
- Override `_getSessionStore()` for a different store, or construct `new SharedStoreSessionStore(store, { prefix, defaultTtlMs })` yourself.

### Rate-limit store

- Resolves the SharedStore **per call**, so limiters created during route registration (before the cluster store exists) still switch over. Until then an internal express-rate-limit `MemoryStore` is used.
- Uses the atomic `increment()` / `decrement()` described above.
- One instance per limiter (express-rate-limit rejects store reuse). Limiters sharing a prefix share a counter — that is how the same guard on several workers adds up.
- Give each `createBruteForceProtection()` a stable `name`. Without it, guards are named `bf1`, `bf2`, … in creation order, which is only consistent when every host runs the same code.
- Override `HttpServer._limiterStore()` or pass `store` to `createBruteForceProtection()` to use something else.
- Cost: one IPC round-trip / Redis call per limited request.

## Caveats

- **Listeners and timers in `appFactory`:** the factory is called once per worker. If you create singletons or listeners outside of services, they will exist per worker — make sure that is intentional.
- **Logging:** every worker writes its own log file — `Logger` inserts `<role><worker id>` into the file name (`app-%DATE%.log` → `app-http2-%DATE%.log`), so no two processes rotate the same file. Use a centralized log collector for production.
- **Singletons across workers:** anything stored in module-level variables is per-worker. Use `SharedStore` for cross-worker coordination.
- **Sticky sessions:** not needed once a cluster SharedStore is set up — sessions are shared automatically (see [Sessions and rate limits](#sessions-and-rate-limits)). Only if you replace `_getSessionStore()` with a per-process store do you need sticky sessions at the reverse proxy.

## Roadmap

All layers 1-6 are available, plus declarative configuration via the config schema. The cluster feature set is feature-complete for the current scope.

## Configuration

Everything described above is also available declaratively via the `cluster` block in `config.json`. The schema is defined in [`figtree-schemas`](https://github.com/stefanwerfling/figtree-schemas) (`SchemaConfigCluster`).

### Full example

```jsonc
{
    "logging":    { "...": "..." },
    "db":         { "...": "..." },
    "httpserver": { "...": "..." },

    "cluster": {
        "enabled": true,
        "roles":   { "http": 4, "cron": 1 },
        "shutdownTimeoutMs": 15000,
        "shutdownSignals":   ["SIGTERM", "SIGINT"],
        "respawn": {
            "backoffMs":    [0, 1000, 5000, 15000, 30000],
            "maxPerWindow": 5,
            "windowMs":     60000
        },
        "sharedStore": {
            "type":      "redis",
            "namespace": "myapp"
        }
    }
}
```

### Field reference

| Field | Type | Default | Description |
|---|---|---|---|
| `enabled` | `boolean` | `false` | Master switch. If false (or missing), `bootstrap()` runs single-process. |
| `workers` | `number` | `os.cpus().length` | Total worker count. Ignored when `roles` is set. |
| `roles` | `Record<string, number>` | — | Worker role assignment. The total worker count is the sum of all values. Each worker receives its role via `WORKER_ROLE` env. |
| `shutdownTimeoutMs` | `number` | `15000` | Time the master waits for workers to exit gracefully before SIGKILL. Should be larger than the worker-side shutdown timeout. |
| `shutdownSignals` | `string[]` | `['SIGTERM', 'SIGINT']` | Signals that trigger a graceful cluster shutdown. |
| `respawn.backoffMs` | `number[]` | `[0, 1000, 5000, 15000, 30000]` | Backoff sequence for crash respawns. |
| `respawn.maxPerWindow` | `number` | `5` | Max crashes per window before the cluster halts. |
| `respawn.windowMs` | `number` | `60000` | Rolling window for the circuit breaker. |
| `sharedStore.type` | `'ipc' \| 'redis'` | `'ipc'` | Backend for `ClusterRegistry` / `ClusterLeader`, sessions, rate limits and cron locks. Without a `sharedStore` block the IPC store is used. |
| `sharedStore.namespace` | `string` | `'sharedstore'` | Key namespace prefix in the store. |

### Auto-wiring `ClusterRegistry` from config

`setupClusterRegistryFromConfig()` reads `cluster.sharedStore` and creates the right `SharedStore` + initializes the `ClusterRegistry` singleton. Call it from your `_initServices()`:

```typescript
import { setupClusterRegistryFromConfig } from 'figtree';

protected override async _initServices(): Promise<void> {
    await setupClusterRegistryFromConfig();   // no-op if cluster.enabled is false; IPC without sharedStore

    this._serviceManager.add(new MariaDBService());
    this._serviceManager.add(new HttpService(),   ['http']);
    this._serviceManager.add(new MyCronJob(),     ['cron']);
}
```

For `sharedStore.type === 'redis'`, the helper requires an initialized `RedisClient` singleton (or pass one explicitly via `options.redisClient`). Typical setup:

```typescript
import { RedisClient, setupClusterRegistryFromConfig } from 'figtree';

protected override async _initServices(): Promise<void> {
    const cfg = ConfigBackend.getInstance().get();

    if (cfg?.db?.redis) {
        RedisClient.getInstance({ url: cfg.db.redis.url, password: cfg.db.redis.password });
    }

    await setupClusterRegistryFromConfig();

    this._serviceManager.add(new RedisDBService());   // connects RedisClient on start
    // ...
}
```

`RedisClient.connect()` is idempotent, so it doesn't matter whether `setupClusterRegistryFromConfig()` or `RedisDBService.start()` connects first.

### Environment variables

Setting any of the following environment variables enables / overrides the corresponding `cluster` field (when `useEnv` is enabled in `Config.load()`):

| Env variable | Maps to |
|---|---|
| `CLUSTER_ENABLED` | `cluster.enabled` (`'1'` or `'true'`) |
| `CLUSTER_WORKERS` | `cluster.workers` |
| `CLUSTER_SHUTDOWN_TIMEOUT_MS` | `cluster.shutdownTimeoutMs` |
| `CLUSTER_SHARED_STORE_TYPE` | `cluster.sharedStore.type` (`'ipc'` or `'redis'`) |
| `CLUSTER_SHARED_STORE_NAMESPACE` | `cluster.sharedStore.namespace` |