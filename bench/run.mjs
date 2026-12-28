#!/usr/bin/env node
/**
 * FigTree benchmark runner.
 *
 *   node bench/run.mjs [--label baseline] [--only B1,B4] [--duration 10] [--conns 32]
 *                      [--store memory|ipc|db] [--db mysql://user:pass@host:port/db]
 *
 * Builds nothing itself — run `npm run build` first (the server imports dist/).
 * Each scenario gets a fresh server process (no state carried over), a warm-up
 * phase, then a measured phase. Results: bench/results/<label>.json + Markdown table on stdout.
 */
import {fork} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import WebSocket from 'ws';
import {runLoad} from './lib/load.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- args -----------------------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const arg = (name, def) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : def;
};

const label = arg('label', 'run');
const only = arg('only', '') ? arg('only').split(',') : null;
const durationMs = Number(arg('duration', '10')) * 1000;
const warmupMs = Number(arg('warmup', '3')) * 1000;
const conns = Number(arg('conns', '32'));
const store = arg('store', 'memory');
const dbUrl = arg('db', process.env.FIGTREE_BENCH_DB ?? '');
const csrf = args.includes('--csrf');
const cpuProf = args.includes('--cpu-prof');
// A/B mode: --variants base=/path/to/dist/index.js,new=dist/index.js --rounds 4
const variants = arg('variants', '') ? arg('variants').split(',').map((v) => {
    const [name, dist] = v.split('=');
    return {name, dist: path.resolve(dist)};
}) : null;
const rounds = Number(arg('rounds', '4'));

const db = dbUrl ? (() => {
    const u = new URL(dbUrl);
    return {host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1)};
})() : null;

// ---- helpers --------------------------------------------------------------------------------------------------------

const startServer = (cfg) => new Promise((resolve, reject) => {
    const child = fork(path.join(here, 'server.mjs'), [], {
        execArgv: cfg.cpuProfDir ? ['--cpu-prof', `--cpu-prof-dir=${cfg.cpuProfDir}`, `--cpu-prof-name=${cfg.cpuProfName}`] : [],
        env: {...process.env, BENCH_CFG: JSON.stringify(cfg), ...(cfg.dist ? {BENCH_DIST: cfg.dist} : {})},
        stdio: ['ignore', 'inherit', 'inherit', 'ipc']
    });

    const pending = [];

    child.on('message', (msg) => {
        if (msg?.type === 'ready') {
            resolve({
                port: msg.port,
                ask: (cmd) => new Promise((res) => {
                    pending.push(res);
                    child.send({cmd: cmd});
                }),
                stop: () => new Promise((res) => {
                    child.once('exit', res);
                    // SIGINT → process.exit() via handler so --cpu-prof gets written
                    child.send({cmd: 'exit'});
                })
            });
        } else if (msg?.type === 'stats' || msg?.type === 'reset-ok') {
            pending.shift()?.(msg.stats);
        }
    });

    child.once('exit', (code) => reject(new Error(`server exited early (${code})`)));
});

const request = (port, method, p, body, headers = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(body);
    const req = http.request({host: '127.0.0.1', port: port, path: p, method: method, headers: {
        ...headers,
        ...(data ? {'content-type': 'application/json', 'content-length': data.length} : {})
    }}, (res) => {
        let buf = '';
        res.on('data', (c) => {
            buf += c;
        });
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: buf}));
    });

    req.on('error', reject);

    if (data) {
        req.write(data);
    }

    req.end();
});

const cookieOf = (res) => (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');

const loginCookie = async(port) => {
    const res = await request(port, 'POST', '/json/v1/bench/login', JSON.stringify({username: 'bench', password: 'x'}));

    if (res.status !== 200) {
        throw new Error(`login failed: ${res.status} ${res.body}`);
    }

    return cookieOf(res);
};

const anonCookie = async(port) => cookieOf(await request(port, 'GET', '/json/v1/bench/ping'));

const BODY = JSON.stringify({
    name: 'Jane Doe',
    email: 'jane@example.org',
    age: 42,
    active: true,
    tags: ['x', 'y', 'z'],
    address: {street: 'Main St 1', zip: '12345', city: 'Berlin'},
    items: Array.from({length: 10}, (_, i) => ({sku: `SKU-${i}`, qty: i + 1, price: 9.99 * i}))
});

const JSON_HDR = {'content-type': 'application/json'};

// ---- scenarios ------------------------------------------------------------------------------------------------------

/**
 * kind: 'http' (default) | 'ws-upgrade' | 'ws-echo'
 * cookie: 'none' | 'anon' | 'login'
 */
const SCENARIOS = [
    {id: 'B0-node', name: 'Reference: bare node:http', path: '/json/v1/bench/ping', cookie: 'none', server: {reference: 'node'}},
    {id: 'B0-express', name: 'Reference: bare Express 5', path: '/json/v1/bench/ping', cookie: 'none', server: {reference: 'express'}},
    {id: 'A0-none', name: 'Ablation: DefaultRoute only', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: []}},
    {id: 'A1-log', name: 'Ablation: DefaultRoute + log', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log']}},
    {id: 'A2-body', name: 'Ablation: DefaultRoute + log + body', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log', 'body']}},
    {id: 'A3-cookie', name: 'Ablation: DefaultRoute + log + body + cookie', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log', 'body', 'cookie']}},
    {id: 'A4-session', name: 'Ablation: DefaultRoute + log + body + cookie + session', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log', 'body', 'cookie', 'session']}},
    {id: 'A5-helmet', name: 'Ablation: DefaultRoute + log + body + cookie + session + helmet', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log', 'body', 'cookie', 'session', 'helmet']}},
    {id: 'A6-limiter', name: 'Ablation: DefaultRoute + log + body + cookie + session + helmet + limiter', path: '/json/v1/bench/ping', cookie: 'anon', server: {layers: ['log', 'body', 'cookie', 'session', 'helmet', 'limiter']}},
    {id: 'B1', name: 'GET without session (no cookie)', path: '/json/v1/bench/ping', cookie: 'none'},
    {id: 'B1n', name: 'GET without cookie, save_uninitialized: false (opt-in)', path: '/json/v1/bench/ping', cookie: 'none',
        server: {saveUninitialized: false}},
    {id: 'B1a', name: 'GET anonymous with cookie', path: '/json/v1/bench/ping', cookie: 'anon'},
    {id: 'B2', name: 'GET + VTS query', path: '/json/v1/bench/query?search=abc&limit=10&offset=0', cookie: 'anon'},
    {id: 'B3', name: 'POST JSON + VTS body', path: '/json/v1/bench/body', method: 'POST', body: BODY, headers: JSON_HDR, cookie: 'anon'},
    {id: 'B4', name: 'GET with logged-in session', path: '/json/v1/bench/me', cookie: 'login'},
    {id: 'B5', name: 'Login + session creation', path: '/json/v1/bench/login', method: 'POST',
        body: JSON.stringify({username: 'bench', password: 'x'}), headers: JSON_HDR, cookie: 'none'},
    {id: 'B6', name: 'ACL + RequestContext + VTS', path: '/json/v1/bench/acl?search=abc&limit=10', cookie: 'login'},
    {id: 'B7', name: 'JSON 100 items + response VTS', path: '/json/v1/bench/list', cookie: 'anon'},
    {id: 'B8', name: 'DB access (MariaDB, 20 rows)', path: '/json/v1/bench/db', cookie: 'anon', needsDb: true},
    {id: 'B9', name: 'Static file (20 KB)', path: '/app.js', cookie: 'anon', server: {publicDir: 'public'}},
    {id: 'B9e', name: 'Static file, publicDirBeforeSession (opt-in)', path: '/app.js', cookie: 'anon',
        server: {publicDir: 'public', publicDirBeforeSession: true}},
    {id: 'B10a', name: 'WS upgrade + close (with session)', kind: 'ws-upgrade', cookie: 'login', server: {ws: true, wsSession: true}},
    {id: 'B10b', name: 'WS echo round trip', kind: 'ws-echo', cookie: 'login', server: {ws: true, wsSession: true}},
    ...[1, 16, 64, 256].map((c) => ({id: `B11-c${c}`, name: `Logged-in GET, ${c} connections`, path: '/json/v1/bench/me', cookie: 'login', conns: c})),
    {id: 'B12-w1', name: 'Cluster 1 worker, IPC store, logged-in GET', path: '/json/v1/bench/me', cookie: 'login', conns: 64,
        server: {workers: 1, sessionStore: 'ipc', port: 39181}},
    {id: 'B12-w4', name: 'Cluster 4 workers, IPC store, logged-in GET', path: '/json/v1/bench/me', cookie: 'login', conns: 64,
        server: {workers: 4, sessionStore: 'ipc', port: 39182}}
];

// ---- ws runners -----------------------------------------------------------------------------------------------------

const wsUpgradeLoad = async(port, cookie, connections, ms) => {
    const deadline = Date.now() + ms;
    let count = 0;
    let errors = 0;
    const lat = [];

    const loop = async() => {
        while (Date.now() < deadline) {
            const t = process.hrtime.bigint();

            // sequential by design: one upgrade in flight per virtual client
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => {
                const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/echo`, {headers: cookie ? {cookie: cookie} : {}});
                ws.once('open', () => {
                    lat.push(Number(process.hrtime.bigint() - t) / 1e6);
                    count++;
                    ws.close();
                });
                ws.once('close', resolve);
                ws.once('error', () => {
                    errors++;
                    resolve();
                });
            });
        }
    };

    const t0 = Date.now();
    await Promise.all(Array.from({length: connections}, loop));
    return summarize(lat, count, errors, (Date.now() - t0) / 1000, connections);
};

const wsEchoLoad = async(port, cookie, connections, ms) => {
    const sockets = await Promise.all(Array.from({length: connections}, () => new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/echo`, {headers: cookie ? {cookie: cookie} : {}});
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
    })));

    const deadline = Date.now() + ms;
    let count = 0;
    const lat = [];
    const msg = JSON.stringify({type: 'echo', payload: 'x'.repeat(64)});

    const t0 = Date.now();
    await Promise.all(sockets.map((ws) => new Promise((resolve) => {
        let t;
        const send = () => {
            if (Date.now() >= deadline) {
                resolve();
                return;
            }

            t = process.hrtime.bigint();
            ws.send(msg);
        };

        ws.on('message', () => {
            lat.push(Number(process.hrtime.bigint() - t) / 1e6);
            count++;
            send();
        });
        send();
    })));

    const res = summarize(lat, count, 0, (Date.now() - t0) / 1000, connections);
    sockets.forEach((ws) => ws.close());
    return res;
};

const summarize = (lat, count, errors, durationS, connections) => {
    const s = Float64Array.from(lat).sort();
    const p = (q) => (s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(q / 100 * s.length) - 1))] : 0);

    return {connections, durationS, requests: count, rps: count / durationS, p50: p(50), p95: p(95), p99: p(99),
        max: s.length ? s[s.length - 1] : 0, errors, non2xx: 0, setCookie: 0, status: {}};
};

// ---- main -----------------------------------------------------------------------------------------------------------

const runScenario = async(sc, dist) => {
    const cfg = {sessionStore: store, csrf: csrf, db: db, dist: dist, ...sc.server,
        ...(cpuProf ? {cpuProfDir: path.join(here, 'results', 'prof', label), cpuProfName: `${sc.id}.cpuprofile`} : {})};
    const srv = await startServer(cfg);

    try {
        let cookie = '';

        if (sc.cookie === 'login') {
            cookie = await loginCookie(srv.port);
        } else if (sc.cookie === 'anon') {
            cookie = await anonCookie(srv.port);
        }

        const c = sc.conns ?? conns;
        const headers = {...(sc.headers ?? {}), ...(cookie ? {cookie: cookie} : {})};
        const load = (ms) => {
            if (sc.kind === 'ws-upgrade') {
                return wsUpgradeLoad(srv.port, cookie, Math.min(c, 16), ms);
            }

            if (sc.kind === 'ws-echo') {
                return wsEchoLoad(srv.port, cookie, c, ms);
            }

            return runLoad({url: `http://127.0.0.1:${srv.port}${sc.path}`, method: sc.method ?? 'GET', headers: headers,
                body: sc.body, connections: c, durationMs: ms, threads: c >= 64 ? 3 : 2});
        };

        await load(warmupMs);
        await srv.ask('reset');
        const result = await load(durationMs);
        const stats = await srv.ask('stats');

        return {...sc, body: undefined, result, server: stats};
    } finally {
        await srv.stop();
    }
};

const fmt = (n, d = 1) => (typeof n === 'number' ? n.toFixed(d) : '-');

const perReq = (s, n, key) => {
    if (s.workers) {
        return s.workers.reduce((a, w) => a + w[key], 0) / n;
    }

    return s[key] / n;
};

const median = (xs) => {
    const s = [...xs].sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const opsPerReq = (r, key) => {
    const s = r.server;
    const sum = s.workers ? s.workers.reduce((a, w) => a + (w[key] ?? 0), 0) : (s[key] ?? 0);
    return sum / Math.max(1, r.result.requests);
};

/**
 * A/B mode: every scenario runs `rounds` times per variant, interleaved in
 * ABBA order so slow drift (thermal throttling, background load) hits both
 * variants equally. Reports medians.
 */
const mainAb = async(selected) => {
    const all = [];

    for (const sc of selected) {
        const runs = Object.fromEntries(variants.map((v) => [v.name, []]));

        for (let r = 0; r < rounds; r++) {
            const order = r % 2 === 0 ? variants : [...variants].reverse();

            for (const v of order) {
                process.stderr.write(`→ ${sc.id} [${v.name}] round ${r + 1}/${rounds} … `);
                // strictly sequential: runs must not share the CPU
                // eslint-disable-next-line no-await-in-loop
                const res = await runScenario(sc, v.dist);
                process.stderr.write(`${fmt(res.result.rps, 0)} req/s\n`);
                runs[v.name].push(res);
            }
        }

        all.push({sc, runs});
    }

    const [va, vb] = variants.map((v) => v.name);
    const lines = [
        `### ${label} — A/B ${va} vs ${vb}, ${rounds} rounds (ABBA), median; store=${store}${csrf ? ' csrf' : ''}, ${durationMs / 1000}s, Node ${process.version}`,
        '',
        `| ID | Scenario | req/s ${va} | req/s ${vb} | Δ req/s | p99 ms ${va} | p99 ms ${vb} | CPU µs/req ${va} | CPU µs/req ${vb} | ` +
            `backend R/W per req ${va} | ${vb} | Set-Cookie % ${va} | ${vb} |`,
        '|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|'
    ];

    const cpuUs = (r) => {
        const s = r.server;
        const ms = s.workers ? s.workers.reduce((a, w) => a + w.cpuUserMs + w.cpuSystemMs, 0) : s.cpuUserMs + s.cpuSystemMs;
        return ms * 1000 / Math.max(1, r.result.requests);
    };

    for (const {sc, runs} of all) {
        const m = (name, f) => median(runs[name].map(f));
        const rpsA = m(va, (r) => r.result.rps);
        const rpsB = m(vb, (r) => r.result.rps);
        const rw = (name) => `${fmt(m(name, (r) => opsPerReq(r, 'backendRead')), 2)} / ${fmt(m(name, (r) => opsPerReq(r, 'backendWrite')), 2)}`;
        const sc100 = (name) => fmt(m(name, (r) => r.result.setCookie / Math.max(1, r.result.requests) * 100), 0);

        lines.push(`| ${sc.id} | ${sc.name} | ${fmt(rpsA, 0)} | ${fmt(rpsB, 0)} | ${rpsB >= rpsA ? '+' : ''}${fmt((rpsB / rpsA - 1) * 100, 0)} % | ` +
            `${fmt(m(va, (r) => r.result.p99), 2)} | ${fmt(m(vb, (r) => r.result.p99), 2)} | ` +
            `${fmt(m(va, cpuUs), 0)} | ${fmt(m(vb, cpuUs), 0)} | ${rw(va)} | ${rw(vb)} | ${sc100(va)} | ${sc100(vb)} |`);
    }

    await fs.mkdir(path.join(here, 'results'), {recursive: true});
    await fs.writeFile(path.join(here, 'results', `${label}.json`), JSON.stringify({
        meta: {label, date: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model, store, csrf, durationMs, warmupMs, rounds,
            variants},
        results: all.map(({sc, runs}) => ({id: sc.id, name: sc.name, runs: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k,
            v.map((r) => ({result: r.result, server: r.server}))]))}))
    }, null, 2));

    const md = lines.join('\n');
    await fs.writeFile(path.join(here, 'results', `${label}.md`), `${md}\n`);
    process.stdout.write(`${md}\n`);
};

const main = async() => {
    const selected = SCENARIOS.filter((s) => (!only || only.includes(s.id) || only.some((o) => s.id.startsWith(`${o}-`) || (o.endsWith('*') && s.id.startsWith(o.slice(0, -1)))))
        && (!s.needsDb || db));
    if (variants) {
        await mainAb(selected);
        return;
    }

    const results = [];

    for (const sc of selected) {
        process.stderr.write(`→ ${sc.id} ${sc.name} … `);
        // scenarios must not overlap (shared CPU) — strictly sequential
        // eslint-disable-next-line no-await-in-loop
        const r = await runScenario(sc);
        process.stderr.write(`${fmt(r.result.rps, 0)} req/s\n`);
        results.push(r);
    }

    const meta = {
        label, date: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model, cores: os.cpus().length,
        store, csrf, durationMs, warmupMs, conns, db: db ? `${db.host}:${db.port}/${db.database}` : null
    };

    await fs.mkdir(path.join(here, 'results'), {recursive: true});
    await fs.writeFile(path.join(here, 'results', `${label}.json`), JSON.stringify({meta, results}, null, 2));

    const lines = [
        `### ${label} — store=${store}${csrf ? ' csrf' : ''}, ${durationMs / 1000}s, Node ${process.version}, ${meta.cpu}`,
        '',
        '| ID | Scenario | Conns | req/s | p50 ms | p95 ms | p99 ms | Errors | Server CPU % | ELU | Heap peak MB | GC ms/s | Sess get/set/touch/destroy per req | RL incr per req | Set-Cookie % |',
        '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|'
    ];

    for (const r of results) {
        const s = r.server;
        const n = Math.max(1, r.result.requests);
        const isCluster = Boolean(s.workers);
        const cpuPct = isCluster ? s.workers.reduce((a, w) => a + w.cpuPct, 0) + s.primaryCpuPct : s.cpuPct;
        const elu = isCluster ? s.workers.reduce((a, w) => a + w.elu, 0) / s.workers.length : s.elu;
        const heap = isCluster ? Math.max(...s.workers.map((w) => w.heapPeakMB)) : s.heapPeakMB;
        const wallS = (isCluster ? s.workers[0].wallMs : s.wallMs) / 1000;
        const gc = (isCluster ? s.workers.reduce((a, w) => a + w.gcMs, 0) : s.gcMs) / wallS;
        const sess = ['sessGet', 'sessSet', 'sessTouch', 'sessDestroy'].map((k) => fmt(perReq(s, n, k), 2)).join(' / ');

        lines.push(`| ${r.id} | ${r.name} | ${r.result.connections} | ${fmt(r.result.rps, 0)} | ${fmt(r.result.p50, 2)} | ${fmt(r.result.p95, 2)} | ` +
            `${fmt(r.result.p99, 2)} | ${r.result.errors + r.result.non2xx} | ${fmt(cpuPct, 0)}${isCluster ? ` (Primary ${fmt(s.primaryCpuPct, 0)})` : ''} | ` +
            `${fmt(elu, 2)} | ${fmt(heap, 0)} | ${fmt(gc, 1)} | ${sess} | ${fmt(perReq(s, n, 'rlIncrement'), 2)} | ` +
            `${fmt(r.result.setCookie / n * 100, 0)} |`);
    }

    const md = lines.join('\n');
    await fs.writeFile(path.join(here, 'results', `${label}.md`), `${md}\n`);
    process.stdout.write(`${md}\n`);
};

await main();
