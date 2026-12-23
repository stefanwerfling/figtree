import { randomUUID } from 'crypto';
import { BackendCluster } from '../Application/BackendCluster.js';
import { Logger } from '../Logger/Logger.js';
import { IPCSharedStore } from '../SharedStore/IPCSharedStore.js';
import { RedisSharedStore } from '../SharedStore/RedisSharedStore.js';
import { ClusterRegistry } from './ClusterRegistry.js';
export const CLUSTER_JOBS_NAMESPACE = 'cron-jobs';
const INVOKE_CHANNEL = 'cron:invoke';
const INVOKE_ACK_CHANNEL = 'cron:invoke:ack';
const DEFAULT_INVOKE_TIMEOUT_MS = 3_000;
export const CLUSTER_JOB_DEFAULT_TTL_MS = 60_000;
export const CLUSTER_JOB_DEFAULT_MIN_HOLD_MS = 5_000;
const DEFAULT_SKEW_WARN_MS = 2_000;
const DEFAULT_SKEW_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const KEY_PREFIX = 'cron';
export class ClusterJobCoordinator {
    static _instance = null;
    static initialize(store, options) {
        ClusterJobCoordinator._instance = new ClusterJobCoordinator(store, options);
        return ClusterJobCoordinator._instance;
    }
    static getInstance() {
        if (ClusterJobCoordinator._instance === null) {
            throw new Error('ClusterJobCoordinator::getInstance: not initialized — call initialize(store) first');
        }
        return ClusterJobCoordinator._instance;
    }
    static hasInstance() {
        return ClusterJobCoordinator._instance !== null;
    }
    static reset() {
        ClusterJobCoordinator._instance = null;
    }
    static describeJob(job) {
        const next = job.getNextRun();
        return {
            cron: job.getCron(),
            exclusive: job.isClusterExclusive(),
            nextRun: next ? next.toISOString() : null,
            runCount: job.getRunCount(),
            skipCount: job.getSkipCount(),
            failCount: job.getFailCount(),
            running: job.isProcessScheduler()
        };
    }
    static lockKey(name) {
        return `${KEY_PREFIX}:lock:${name}`;
    }
    static stateKey(name) {
        return `${KEY_PREFIX}:state:${name}`;
    }
    _store;
    _workerId;
    _skewWarnMs;
    _skewCheckIntervalMs;
    _releaseTimers = new Set();
    _invokeTimeoutMs;
    _explicitRegistry;
    _jobsProvider = () => [];
    _pendingInvokes = new Map();
    _onInvokeRequestBound = (msg) => {
        this._onInvokeRequest(msg).catch((err) => {
            Logger.getLogger().warn('ClusterJobCoordinator: handling an invoke request failed', err);
        });
    };
    _onInvokeAckBound = (msg) => {
        this._pendingInvokes.get(msg.requestId)?.(msg);
    };
    _skewTimer = null;
    _lastSkewMs = null;
    _started = false;
    constructor(store, options) {
        this._store = store;
        this._workerId = options?.workerId ?? BackendCluster.getWorkerId();
        this._skewWarnMs = options?.skewWarnMs ?? DEFAULT_SKEW_WARN_MS;
        this._skewCheckIntervalMs = options?.skewCheckIntervalMs ?? DEFAULT_SKEW_CHECK_INTERVAL_MS;
        this._explicitRegistry = options?.registry ?? null;
        this._invokeTimeoutMs = options?.invokeTimeoutMs ?? DEFAULT_INVOKE_TIMEOUT_MS;
    }
    setJobsProvider(provider) {
        this._jobsProvider = provider;
    }
    getNamespace() {
        return CLUSTER_JOBS_NAMESPACE;
    }
    serialize() {
        const jobs = {};
        for (const job of this._jobsProvider()) {
            jobs[job.getServiceName()] = ClusterJobCoordinator.describeJob(job);
        }
        return { jobs: jobs };
    }
    getStore() {
        return this._store;
    }
    getWorkerId() {
        return this._workerId;
    }
    getScope() {
        if (this._store instanceof RedisSharedStore) {
            return 'cluster';
        }
        if (this._store instanceof IPCSharedStore) {
            return 'host';
        }
        return 'custom';
    }
    getLastSkewMs() {
        return this._lastSkewMs;
    }
    async start() {
        if (this._started) {
            return;
        }
        this._started = true;
        switch (this.getScope()) {
            case 'cluster':
                Logger.getLogger().info('ClusterJobCoordinator: cron exclusivity is cluster-wide (Redis).');
                break;
            case 'host':
                Logger.getLogger().info('ClusterJobCoordinator: cron exclusivity is host-local (IPC) — use a Redis sharedStore when running on multiple hosts.');
                break;
            default:
                Logger.getLogger().info('ClusterJobCoordinator: cron exclusivity via custom SharedStore.');
        }
        await this._store.subscribe(INVOKE_CHANNEL, this._onInvokeRequestBound);
        await this._store.subscribe(INVOKE_ACK_CHANNEL, this._onInvokeAckBound);
        await this.checkClockSkew();
        if (this._skewCheckIntervalMs > 0) {
            this._skewTimer = setInterval(() => {
                this.checkClockSkew().catch(() => undefined);
            }, this._skewCheckIntervalMs);
            this._skewTimer.unref();
        }
    }
    async stop() {
        if (this._started) {
            await this._store.unsubscribe(INVOKE_CHANNEL, this._onInvokeRequestBound).catch(() => undefined);
            await this._store.unsubscribe(INVOKE_ACK_CHANNEL, this._onInvokeAckBound).catch(() => undefined);
        }
        this._started = false;
        if (this._skewTimer) {
            clearInterval(this._skewTimer);
            this._skewTimer = null;
        }
        for (const timer of this._releaseTimers) {
            clearTimeout(timer);
        }
        this._releaseTimers.clear();
    }
    async checkClockSkew() {
        try {
            const t0 = Date.now();
            const server = await this._store.serverTime();
            const t1 = Date.now();
            if (server === null) {
                this._lastSkewMs = null;
                return null;
            }
            const skew = server - Math.round((t0 + t1) / 2);
            this._lastSkewMs = skew;
            if (Math.abs(skew) > this._skewWarnMs) {
                Logger.getLogger().warn(`ClusterJobCoordinator: local clock differs from the shared store clock by ${skew} ms ` +
                    `(threshold ${this._skewWarnMs} ms). Sync the hosts via NTP, or raise the jobs' min-hold time.`);
            }
            return skew;
        }
        catch (err) {
            Logger.getLogger().warn('ClusterJobCoordinator: clock-skew check failed', err);
            return null;
        }
    }
    async runExclusive(name, body, options) {
        const ttlMs = options?.ttlMs ?? CLUSTER_JOB_DEFAULT_TTL_MS;
        const minHoldMs = Math.min(options?.minHoldMs ?? CLUSTER_JOB_DEFAULT_MIN_HOLD_MS, Math.floor(ttlMs / 2));
        const lease = this._store.createLease(ClusterJobCoordinator.lockKey(name), { ttlMs: ttlMs });
        let acquired;
        try {
            acquired = await lease.acquire();
        }
        catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: lock for job '${name}' failed — skipping this run`, err);
            return { outcome: 'skipped', reason: 'store-error' };
        }
        if (!acquired) {
            return { outcome: 'skipped', reason: 'locked' };
        }
        const startedAt = Date.now();
        try {
            options?.onStart?.();
        }
        catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: onStart of job '${name}' threw`, err);
        }
        const renewTimer = this._startRenew(name, lease, ttlMs);
        await this._writeState(name, {
            runningOn: this._workerId,
            runningSince: new Date(startedAt).toISOString()
        });
        let result;
        try {
            result = await body();
        }
        catch (err) {
            result = { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        finally {
            clearInterval(renewTimer);
        }
        const finishedAt = Date.now();
        await this._writeState(name, {
            runningOn: null,
            runningSince: null,
            lastRunBy: this._workerId,
            lastRunAt: new Date(finishedAt).toISOString(),
            lastResult: result.ok ? 'success' : 'error',
            lastError: result.ok ? null : result.error ?? 'Unknown error',
            lastDurationMs: finishedAt - startedAt
        });
        this._releaseAfterMinHold(name, lease, startedAt + minHoldMs - finishedAt);
        return { outcome: 'ran', ok: result.ok };
    }
    async getState(name) {
        return await this._store.get(ClusterJobCoordinator.stateKey(name)) ?? null;
    }
    async isLocked(name) {
        return this._store.has(ClusterJobCoordinator.lockKey(name));
    }
    async invoke(name, timeoutMs = this._invokeTimeoutMs) {
        const requestId = randomUUID();
        const expected = await this._workersWithJob(name);
        const acks = new Map();
        const decided = new Promise((resolve) => {
            const timer = setTimeout(() => resolve('final'), timeoutMs);
            this._pendingInvokes.set(requestId, (ack) => {
                acks.set(ack.workerId, ack.result);
                if (ack.result === 'started') {
                    clearTimeout(timer);
                    resolve('started');
                    return;
                }
                if (expected.size > 0 && [...expected].every((w) => acks.has(w))) {
                    clearTimeout(timer);
                    resolve('final');
                }
            });
        });
        try {
            await this._store.publish(INVOKE_CHANNEL, {
                requestId: requestId,
                name: name,
                from: this._workerId
            });
            await decided;
        }
        finally {
            this._pendingInvokes.delete(requestId);
        }
        for (const [workerId, result] of acks) {
            if (result === 'started') {
                return { status: 'started', workerId: workerId };
            }
        }
        if ([...acks.values()].includes('busy')) {
            const state = await this.getState(name).catch(() => null);
            return { status: 'busy', runningOn: state?.runningOn ?? null };
        }
        return { status: 'not-found' };
    }
    async getClusterJobs() {
        const registry = this._getRegistry();
        const published = registry
            ? await registry.queryAll(CLUSTER_JOBS_NAMESPACE)
            : { [this._workerId]: this.serialize() };
        published[this._workerId] = this.serialize();
        const byName = new Map();
        for (const [workerId, entry] of Object.entries(published)) {
            for (const [name, info] of Object.entries(entry?.jobs ?? {})) {
                const workers = byName.get(name) ?? {};
                workers[workerId] = info;
                byName.set(name, workers);
            }
        }
        const names = [...byName.keys()].sort();
        return Promise.all(names.map(async (name) => {
            const [state, locked] = await Promise.all([this.getState(name), this.isLocked(name)]);
            return {
                name: name,
                workers: byName.get(name) ?? {},
                state: state,
                locked: locked,
                stale: state?.runningOn !== null && state?.runningOn !== undefined && !locked
            };
        }));
    }
    async _onInvokeRequest(msg) {
        const job = this._jobsProvider().find((j) => j.getServiceName() === msg.name);
        if (!job) {
            return;
        }
        const ack = (result) => {
            this._store.publish(INVOKE_ACK_CHANNEL, {
                requestId: msg.requestId,
                workerId: this._workerId,
                result: result
            }).catch((err) => {
                Logger.getLogger().warn('ClusterJobCoordinator: publishing an invoke ack failed', err);
            });
        };
        let started = false;
        const outcome = await job.runManually(() => {
            started = true;
            ack('started');
            Logger.getLogger().info(`Job ${msg.name} invoked cluster-wide (requested by ${msg.from})`);
        });
        if (started) {
            return;
        }
        ack(outcome === null ? 'stopped' : 'busy');
    }
    async _workersWithJob(name) {
        const registry = this._getRegistry();
        const workers = new Set();
        if (this._jobsProvider().some((j) => j.getServiceName() === name)) {
            workers.add(this._workerId);
        }
        if (registry) {
            try {
                const all = await registry.queryAll(CLUSTER_JOBS_NAMESPACE);
                for (const [workerId, entry] of Object.entries(all)) {
                    if (entry?.jobs?.[name]) {
                        workers.add(workerId);
                    }
                }
            }
            catch {
            }
        }
        return workers;
    }
    _getRegistry() {
        if (this._explicitRegistry) {
            return this._explicitRegistry;
        }
        return ClusterRegistry.hasInstance() ? ClusterRegistry.getInstance() : null;
    }
    _startRenew(name, lease, ttlMs) {
        const timer = setInterval(() => {
            lease.renew().then((ok) => {
                if (!ok) {
                    Logger.getLogger().warn(`ClusterJobCoordinator: lost the lock of job '${name}' while running — ` +
                        'another worker may start it before this run finishes.');
                }
            }).catch((err) => {
                Logger.getLogger().warn(`ClusterJobCoordinator: renewing the lock of job '${name}' failed`, err);
            });
        }, Math.max(1, Math.floor(ttlMs / 3)));
        timer.unref();
        return timer;
    }
    _releaseAfterMinHold(name, lease, delayMs) {
        const release = () => {
            lease.release().catch((err) => {
                Logger.getLogger().warn(`ClusterJobCoordinator: releasing the lock of job '${name}' failed`, err);
            });
        };
        if (delayMs <= 0) {
            release();
            return;
        }
        const timer = setTimeout(() => {
            this._releaseTimers.delete(timer);
            release();
        }, delayMs);
        timer.unref();
        this._releaseTimers.add(timer);
    }
    async _writeState(name, patch) {
        const key = ClusterJobCoordinator.stateKey(name);
        try {
            const current = await this._store.get(key);
            const next = {
                runningOn: null,
                runningSince: null,
                lastRunBy: null,
                lastRunAt: null,
                lastResult: null,
                lastError: null,
                lastDurationMs: null,
                ...current,
                ...patch
            };
            await this._store.set(key, next);
        }
        catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: writing state of job '${name}' failed`, err);
        }
    }
}
//# sourceMappingURL=ClusterJobCoordinator.js.map