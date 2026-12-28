#!/usr/bin/env node
/**
 * Summarize a V8 .cpuprofile by self time per component:
 *   node_modules package, FigTree dist/ file, node: internals, GC, idle.
 *
 *   node bench/profile.mjs bench/results/prof/<label>/<ID>.cpuprofile [--top 25]
 */
import fs from 'node:fs/promises';

const file = process.argv[2];
const topIdx = process.argv.indexOf('--top');
const top = topIdx > 0 ? Number(process.argv[topIdx + 1]) : 25;
const prof = JSON.parse(await fs.readFile(file, 'utf8'));

const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const self = new Map();

// samples + timeDeltas → self time per node
for (let i = 0; i < prof.samples.length; i++) {
    const id = prof.samples[i];
    self.set(id, (self.get(id) ?? 0) + (prof.timeDeltas[i] ?? 0));
}

const category = (n) => {
    const url = n.callFrame.url ?? '';
    const fn = n.callFrame.functionName;

    if (fn === '(garbage collector)') {
        return '(gc)';
    }

    if (fn === '(idle)') {
        return '(idle)';
    }

    if (fn === '(program)' || fn === '(root)') {
        return '(program/native)';
    }

    const nm = url.lastIndexOf('node_modules/');

    if (nm >= 0) {
        const rest = url.slice(nm + 'node_modules/'.length).split('/');
        return `pkg:${rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]}`;
    }

    const dist = url.indexOf('/dist/');

    if (dist >= 0) {
        return `figtree:${url.slice(dist + 6)}`;
    }

    if (url.includes('/bench/')) {
        return 'bench-harness';
    }

    if (url.startsWith('node:')) {
        return `node:${url.slice(5).split('/')[0]}`;
    }

    return url === '' ? '(native)' : url;
};

const cats = new Map();
const fns = new Map();
let total = 0;

for (const [id, t] of self) {
    const n = byId.get(id);
    const c = category(n);
    total += t;
    cats.set(c, (cats.get(c) ?? 0) + t);

    const key = `${c}  ${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber + 1}`;
    fns.set(key, (fns.get(key) ?? 0) + t);
}

const busy = total - (cats.get('(idle)') ?? 0);
const pct = (t) => `${(t / busy * 100).toFixed(1).padStart(5)} %`;

process.stdout.write(`${file}\nbusy ${(busy / 1000).toFixed(0)} ms (idle excluded)\n\n-- by component --\n`);

for (const [c, t] of [...cats].filter(([c]) => c !== '(idle)').sort((a, b) => b[1] - a[1]).slice(0, top)) {
    process.stdout.write(`${pct(t)}  ${c}\n`);
}

process.stdout.write('\n-- top functions (self) --\n');

for (const [k, t] of [...fns].filter(([k]) => !k.startsWith('(idle)')).sort((a, b) => b[1] - a[1]).slice(0, top)) {
    process.stdout.write(`${pct(t)}  ${k}\n`);
}
