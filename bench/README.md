# FigTree benchmarks

Reproducible HTTP benchmarks of the **full FigTree request lifecycle** (helmet, rate limiter,
body/cookie parser, express-session, optional CSRF, `DefaultRoute` + VTS, ACL, RequestContext)
against reference floors (bare `node:http`, bare Express 5). No extra dependencies: the load
generator is a closed-loop keep-alive client on `node:http` + `worker_threads`.

## Run

```bash
npm run build                                   # the bench server imports dist/
node bench/run.mjs --label baseline             # all scenarios except B8 (needs a DB)
node bench/run.mjs --label x --only B1,B4,B11   # subset (prefix match for B11 / B12, 'A*' = ablation)
node bench/run.mjs --label x --store ipc        # session store: memory (default) | ipc | db
node bench/run.mjs --label x --cpu-prof         # V8 CPU profile per scenario → bench/results/prof/<label>/
node bench/profile.mjs bench/results/prof/<label>/B4.cpuprofile   # self time per component
```

### A/B against another build (recommended on a busy machine)

```bash
git worktree add --detach /tmp/figtree-base HEAD && ln -s "$PWD/node_modules" /tmp/figtree-base/node_modules
(cd /tmp/figtree-base && npx tsc --project tsconfig.json)
node bench/run.mjs --label ab --variants base=/tmp/figtree-base/dist/index.js,new=dist/index.js --rounds 3 --only B1,B4
```

Each scenario runs `rounds` times per variant in ABBA order; the table reports medians, CPU µs per
request and the real backend reads/writes per request (IPC SharedStore calls or SQL statements).
On a developer machine with other load, sequential runs minutes apart drift by ±30–50 % — only
interleaved A/B results are comparable.

Options: `--duration <s>` (10), `--warmup <s>` (3), `--conns <n>` (32), `--csrf`,
`--db mysql://user:pass@host:port/db` (or `FIGTREE_BENCH_DB`) for B8 and `--store db`.

Throw-away MariaDB for B8 / `--store db`:

```bash
docker run -d --rm --name figtree-bench-mariadb -e MARIADB_ROOT_PASSWORD=bench \
  -e MARIADB_DATABASE=ftbench -e MARIADB_USER=bench -e MARIADB_PASSWORD=bench \
  -p 127.0.0.1:3399:3306 --tmpfs /var/lib/mysql:rw mariadb:11
export FIGTREE_BENCH_DB=mysql://bench:bench@127.0.0.1:3399/ftbench
```

Results: `bench/results/<label>.json` (raw) and `bench/results/<label>.md` (table).

## Scenarios

| ID | Scenario |
|---|---|
| B0-node / B0-express | Reference floors: same JSON response without FigTree |
| A0 … A6 | Layer ablation: DefaultRoute, then + log, body, cookie, session, helmet, limiter |
| B1 / B1a | Simple GET without cookie (bot / health check) / anonymous with cookie |
| B1n | B1 with `save_uninitialized: false` |
| B2 | GET + VTS query validation |
| B3 | POST JSON (~600 B) + VTS body validation |
| B4 | GET with a logged-in session + session schema |
| B5 | Login: creates a session (no password hashing — it would dominate) |
| B6 | ACL check + RequestContext (AsyncLocalStorage) + VTS |
| B7 | 100-item JSON response + response VTS validation |
| B8 | MariaDB query (20 rows, TypeORM) |
| B9 / B9e | Static 20 KB file from `publicDir` / with `publicDirBeforeSession: true` |
| B10a / B10b | WebSocket upgrade with session / echo round trip |
| B11-c* | Logged-in GET at 1 / 16 / 64 / 256 connections |
| B12-w* | `node:cluster` with 1 / 4 workers, sessions + rate limit through the IPC SharedStore |

## Metrics

Client: req/s, p50/p95/p99 latency, errors (+ non-2xx), share of responses with `Set-Cookie`.
Server (in-process, reset after warm-up): CPU % (user + system), event loop utilization,
heap peak, GC pause ms per second, session-store calls (get / set / touch / destroy), the real
backend operations behind the store (`backendRead` / `backendWrite`) and rate-limit store
increments per request. In cluster mode CPU is summed over workers + primary.

## Notes

- The anonymous rate limit (100 per 15 min) is raised in the bench server so the normal path is
  measured; the limiter itself still runs on every `/json/` request.
- Client and server share the machine. Compare runs on the same machine only, and keep it idle.
- The ablation scenarios rebuild FigTree's pre-route pipeline in the bench server
  (`cfg.layers`); without `cfg.layers` the real `HttpServer` pipeline runs unchanged.
