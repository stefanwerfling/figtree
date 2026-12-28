/**
 * Load the FigTree build under test. `BENCH_DIST` points at another build's
 * dist/index.js (e.g. a git worktree of the baseline) for A/B comparisons.
 */
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const figtreeDist = () => process.env.BENCH_DIST ?? path.resolve(here, '../../dist/index.js');

export const loadFigtree = async() => import(pathToFileURL(figtreeDist()).href);
