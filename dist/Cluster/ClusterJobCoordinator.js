import { BackendCluster } from '../Application/BackendCluster.js';
import { Logger } from '../Logger/Logger.js';
import { IPCSharedStore } from '../SharedStore/IPCSharedStore.js';
import { RedisSharedStore } from '../SharedStore/RedisSharedStore.js';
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
    _skewTimer = null;
    _lastSkewMs = null;
    _started = false;
    constructor(store, options) {
        this._store = store;
        this._workerId = options?.workerId ?? BackendCluster.getWorkerId();
        this._skewWarnMs = options?.skewWarnMs ?? DEFAULT_SKEW_WARN_MS;
        this._skewCheckIntervalMs = options?.skewCheckIntervalMs ?? DEFAULT_SKEW_CHECK_INTERVAL_MS;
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
        await this.checkClockSkew();
        if (this._skewCheckIntervalMs > 0) {
            this._skewTimer = setInterval(() => {
                this.checkClockSkew().catch(() => undefined);
            }, this._skewCheckIntervalMs);
            this._skewTimer.unref();
        }
    }
    async stop() {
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