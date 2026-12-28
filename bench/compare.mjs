#!/usr/bin/env node
/**
 * Compare two benchmark result files scenario by scenario.
 *
 *   node bench/compare.mjs bench/results/baseline-memory.json bench/results/phase3-memory.json
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const [aFile, bFile] = process.argv.slice(2);
const load = async(f) => JSON.parse(await fs.readFile(f, 'utf8'));
const a = await load(aFile);
const b = await load(bFile);
const byId = new Map(a.results.map((r) => [r.id, r]));

const sess = (r) => {
    const s = r.server;
    const n = Math.max(1, r.result.requests);
    const sum = (k) => (s.workers ? s.workers.reduce((x, w) => x + w[k], 0) : s[k]);
    return (sum('sessGet') + sum('sessSet') + sum('sessTouch') + sum('sessDestroy')) / n;
};

const pct = (x, y) => `${y >= x ? '+' : ''}${((y / x - 1) * 100).toFixed(0)} %`;
const lines = [
    `### ${path.basename(aFile, '.json')} → ${path.basename(bFile, '.json')}`,
    '',
    '| ID | Scenario | req/s before | req/s after | Δ | p99 before | p99 after | store ops/req before | store ops/req after | Set-Cookie % before | after |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
];

for (const r of b.results) {
    const o = byId.get(r.id);

    if (!o) {
        continue;
    }

    const sc = (x) => (x.result.setCookie / Math.max(1, x.result.requests) * 100).toFixed(0);

    lines.push(`| ${r.id} | ${r.name} | ${o.result.rps.toFixed(0)} | ${r.result.rps.toFixed(0)} | ${pct(o.result.rps, r.result.rps)} | ` +
        `${o.result.p99.toFixed(2)} | ${r.result.p99.toFixed(2)} | ${sess(o).toFixed(2)} | ${sess(r).toFixed(2)} | ${sc(o)} | ${sc(r)} |`);
}

process.stdout.write(`${lines.join('\n')}\n`);
