/**
 * Dependency-free closed-loop HTTP load generator.
 *
 * Spawns `threads` worker threads; each worker keeps `connections / threads`
 * keep-alive connections busy (one in-flight request per connection) for
 * `durationMs` and records per-request latency. The main thread merges the
 * latency samples and computes percentiles.
 *
 * Usage (programmatic): `await runLoad({url, method, headers, body, connections, durationMs, threads})`
 */
import http from 'node:http';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';

const percentile = (sorted, p) => {
    if (sorted.length === 0) {
        return 0;
    }

    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
};

/**
 * Worker: run `connections` closed loops against the target.
 * @param {object} opts
 */
const workerMain = async(opts) => {
    const url = new URL(opts.url);
    const agent = new http.Agent({keepAlive: true, maxSockets: opts.connections, maxFreeSockets: opts.connections});
    const latencies = new Float64Array(4_000_000);
    let count = 0;
    let errors = 0;
    let setCookie = 0;
    const status = {};
    const bodyBuf = opts.body === undefined ? null : Buffer.from(opts.body);
    const headers = {...opts.headers};

    if (bodyBuf) {
        headers['content-length'] = String(bodyBuf.length);
    }

    const deadline = Date.now() + opts.durationMs;

    const one = () => new Promise((resolve) => {
        const start = process.hrtime.bigint();
        const req = http.request({
            host: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            method: opts.method,
            headers: headers,
            agent: agent
        }, (res) => {
            if (res.headers['set-cookie']) {
                setCookie++;
            }

            res.on('data', () => {});
            res.on('end', () => {
                const ms = Number(process.hrtime.bigint() - start) / 1e6;

                if (count < latencies.length) {
                    latencies[count] = ms;
                }

                count++;
                status[res.statusCode] = (status[res.statusCode] ?? 0) + 1;
                resolve();
            });
        });

        req.on('error', () => {
            errors++;
            resolve();
        });

        if (bodyBuf) {
            req.write(bodyBuf);
        }

        req.end();
    });

    const loop = async() => {
        while (Date.now() < deadline) {
            // closed loop: one in-flight request per connection, strictly sequential
            // eslint-disable-next-line no-await-in-loop
            await one();
        }
    };

    await Promise.all(Array.from({length: opts.connections}, loop));
    agent.destroy();

    parentPort.postMessage({
        count: count,
        errors: errors,
        setCookie: setCookie,
        status: status,
        latencies: latencies.slice(0, Math.min(count, latencies.length))
    });
};

if (!isMainThread && workerData?.__load) {
    await workerMain(workerData.opts);
}

/**
 * Run a load test.
 * @param {{url: string, method?: string, headers?: object, body?: string, connections?: number, durationMs?: number, threads?: number}} cfg
 */
export const runLoad = async(cfg) => {
    const connections = cfg.connections ?? 32;
    const threads = Math.max(1, Math.min(cfg.threads ?? 2, connections));
    const durationMs = cfg.durationMs ?? 10_000;
    const perThread = Array.from({length: threads}, (_, i) => Math.floor(connections / threads) + (i < connections % threads ? 1 : 0));
    const self = fileURLToPath(import.meta.url);
    const t0 = Date.now();

    const results = await Promise.all(perThread.map((conns) => new Promise((resolve, reject) => {
        const w = new Worker(self, {
            workerData: {
                __load: true,
                opts: {
                    url: cfg.url,
                    method: cfg.method ?? 'GET',
                    headers: cfg.headers ?? {},
                    body: cfg.body,
                    connections: conns,
                    durationMs: durationMs
                }
            }
        });

        w.once('message', resolve);
        w.once('error', reject);
    })));

    const elapsedS = (Date.now() - t0) / 1000;
    let count = 0;
    let errors = 0;
    let setCookie = 0;
    const status = {};
    let total = 0;

    for (const r of results) {
        count += r.count;
        errors += r.errors;
        setCookie += r.setCookie;
        total += r.latencies.length;

        for (const [k, v] of Object.entries(r.status)) {
            status[k] = (status[k] ?? 0) + v;
        }
    }

    const all = new Float64Array(total);
    let off = 0;

    for (const r of results) {
        all.set(r.latencies, off);
        off += r.latencies.length;
    }

    all.sort();

    const non2xx = Object.entries(status).filter(([k]) => !k.startsWith('2')).reduce((a, [, v]) => a + v, 0);

    return {
        connections: connections,
        durationS: elapsedS,
        requests: count,
        rps: count / elapsedS,
        p50: percentile(all, 50),
        p95: percentile(all, 95),
        p99: percentile(all, 99),
        max: all.length ? all[all.length - 1] : 0,
        errors: errors,
        non2xx: non2xx,
        setCookie: setCookie,
        status: status
    };
};
