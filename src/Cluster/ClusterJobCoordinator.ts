import {randomUUID} from 'crypto';
import {BackendCluster} from '../Application/BackendCluster.js';
import {Logger} from '../Logger/Logger.js';
import {IPCSharedStore} from '../SharedStore/IPCSharedStore.js';
import {RedisSharedStore} from '../SharedStore/RedisSharedStore.js';
import {SharedStore} from '../SharedStore/SharedStore.js';
import {
    ClusterJob,
    ClusterJobBodyResult,
    ClusterJobInfo,
    ClusterJobInvokeResult,
    ClusterJobRunOutcome,
    ClusterJobState,
    ClusterJobWorkerInfo
} from './ClusterJob.js';
import {ClusterLease} from './ClusterLease.js';
import {ClusterPublishable} from './ClusterPublishable.js';
import {ClusterRegistry} from './ClusterRegistry.js';

/**
 * Options for `ClusterJobCoordinator`.
 */
export type ClusterJobCoordinatorOptions = {
    /** Worker id written into the job state. Default `BackendCluster.getWorkerId()`. */
    workerId?: string;
    /** Warn when the local clock differs from the store clock by more than this. Default 2000 ms. */
    skewWarnMs?: number;
    /** Interval of the periodic clock-skew check. Default 10 min. 0 disables the periodic check. */
    skewCheckIntervalMs?: number;
    /**
     * Registry used for the cluster-wide job view and to know which workers
     * hold a job. Default: the `ClusterRegistry` singleton, if initialized.
     */
    registry?: ClusterRegistry;
    /** How long `invoke()` waits for a worker to answer. Default 3000 ms. */
    invokeTimeoutMs?: number;
};

/**
 * Per-run options for `runExclusive()`.
 */
export type ClusterJobRunOptions = {
    /** Lease TTL while running (renewed every ttlMs/3). Default 60 s. */
    ttlMs?: number;
    /**
     * Minimum time the lock is held after the run started, even if the body
     * finished earlier — so a host whose clock lags behind does not start the
     * same tick again. Capped at ttlMs/2. Default 5 s.
     */
    minHoldMs?: number;
    /** Fires right after the lock was acquired, before the body starts. */
    onStart?: () => void;
};

/**
 * Registry namespace of the per-worker job info.
 */
export const CLUSTER_JOBS_NAMESPACE = 'cron-jobs';

/**
 * Payload published per worker under `CLUSTER_JOBS_NAMESPACE`.
 */
export type ClusterJobsPublished = {
    jobs: Record<string, ClusterJobWorkerInfo>;
};

type InvokeRequest = {
    requestId: string;
    name: string;
    from: string;
};

type InvokeAck = {
    requestId: string;
    workerId: string;
    result: 'started' | 'busy' | 'stopped';
};

const INVOKE_CHANNEL = 'cron:invoke';
const INVOKE_ACK_CHANNEL = 'cron:invoke:ack';
const DEFAULT_INVOKE_TIMEOUT_MS = 3_000;

export const CLUSTER_JOB_DEFAULT_TTL_MS = 60_000;
export const CLUSTER_JOB_DEFAULT_MIN_HOLD_MS = 5_000;

const DEFAULT_SKEW_WARN_MS = 2_000;
const DEFAULT_SKEW_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const KEY_PREFIX = 'cron';

/**
 * ClusterJobCoordinator — bridge between scheduled jobs and the cluster.
 *
 * Jobs only talk to the coordinator; it hides leases, hosts and the store
 * backend (IPC = one host, Redis = many hosts):
 *
 * - **Exclusivity** — `runExclusive()` holds the lease `cron:lock:<name>` for
 *   the duration of the run (renewed), and at least `minHoldMs`. A tick that
 *   finds the lease taken is skipped, which prevents duplicate ticks across
 *   hosts as well as overlapping runs of long jobs.
 * - **Failover** — a host that dies mid-run stops renewing; the lease expires
 *   after `ttlMs` and the next tick runs elsewhere. The interrupted run is not
 *   retried.
 * - **Clock skew** — compares the local clock with the store clock
 *   (`SharedStore.serverTime()`, Redis `TIME`) and warns on drift.
 * - **State** — `cron:state:<name>` records where the job runs / last ran.
 * - **Visibility** — publishes per-worker job counters (`cron-jobs` registry
 *   namespace); `getClusterJobs()` merges them with state + lock.
 * - **Invoke** — `invoke(name)` runs a job once cluster-wide on whichever
 *   worker has it (Pub/Sub `cron:invoke`), honoring the lock.
 *
 * Without a coordinator (no cluster set up) jobs run exactly as before.
 */
export class ClusterJobCoordinator implements ClusterPublishable {

    /**
     * Singleton instance.
     * @private
     */
    private static _instance: ClusterJobCoordinator | null = null;

    /**
     * Configure the singleton.
     * @param {SharedStore} store
     * @param {ClusterJobCoordinatorOptions} options
     * @return {ClusterJobCoordinator}
     */
    public static initialize(store: SharedStore, options?: ClusterJobCoordinatorOptions): ClusterJobCoordinator {
        ClusterJobCoordinator._instance = new ClusterJobCoordinator(store, options);
        return ClusterJobCoordinator._instance;
    }

    /**
     * Return the singleton.
     * @return {ClusterJobCoordinator}
     */
    public static getInstance(): ClusterJobCoordinator {
        if (ClusterJobCoordinator._instance === null) {
            throw new Error('ClusterJobCoordinator::getInstance: not initialized — call initialize(store) first');
        }

        return ClusterJobCoordinator._instance;
    }

    /**
     * Has the singleton been configured?
     * @return {boolean}
     */
    public static hasInstance(): boolean {
        return ClusterJobCoordinator._instance !== null;
    }

    /**
     * Drop the singleton (tests / shutdown).
     */
    public static reset(): void {
        ClusterJobCoordinator._instance = null;
    }

    /**
     * Per-worker info of a job, as published in the `cron-jobs` namespace.
     * @param {ClusterJob} job
     * @return {ClusterJobWorkerInfo}
     */
    public static describeJob(job: ClusterJob): ClusterJobWorkerInfo {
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

    /**
     * Lease key of a job.
     * @param {string} name
     * @return {string}
     */
    public static lockKey(name: string): string {
        return `${KEY_PREFIX}:lock:${name}`;
    }

    /**
     * State key of a job.
     * @param {string} name
     * @return {string}
     */
    public static stateKey(name: string): string {
        return `${KEY_PREFIX}:state:${name}`;
    }

    protected readonly _store: SharedStore;
    protected readonly _workerId: string;
    protected readonly _skewWarnMs: number;
    protected readonly _skewCheckIntervalMs: number;

    /**
     * Pending delayed lease releases (min-hold) — cancelled on stop().
     * @protected
     */
    protected readonly _releaseTimers = new Set<NodeJS.Timeout>();

    protected readonly _invokeTimeoutMs: number;
    protected readonly _explicitRegistry: ClusterRegistry | null;
    protected _jobsProvider: () => ClusterJob[] = () => [];

    /**
     * Pending invoke() calls — requestId → ack handler.
     * @protected
     */
    protected readonly _pendingInvokes = new Map<string, (ack: InvokeAck) => void>();

    protected readonly _onInvokeRequestBound = (msg: InvokeRequest): void => {
        this._onInvokeRequest(msg).catch((err) => {
            Logger.getLogger().warn('ClusterJobCoordinator: handling an invoke request failed', err);
        });
    };

    protected readonly _onInvokeAckBound = (msg: InvokeAck): void => {
        this._pendingInvokes.get(msg.requestId)?.(msg);
    };

    protected _skewTimer: NodeJS.Timeout | null = null;
    protected _lastSkewMs: number | null = null;
    protected _started = false;

    /**
     * Constructor
     * @param {SharedStore} store
     * @param {ClusterJobCoordinatorOptions} options
     */
    public constructor(store: SharedStore, options?: ClusterJobCoordinatorOptions) {
        this._store = store;
        this._workerId = options?.workerId ?? BackendCluster.getWorkerId();
        this._skewWarnMs = options?.skewWarnMs ?? DEFAULT_SKEW_WARN_MS;
        this._skewCheckIntervalMs = options?.skewCheckIntervalMs ?? DEFAULT_SKEW_CHECK_INTERVAL_MS;
        this._explicitRegistry = options?.registry ?? null;
        this._invokeTimeoutMs = options?.invokeTimeoutMs ?? DEFAULT_INVOKE_TIMEOUT_MS;
    }

    /**
     * Tell the coordinator which jobs live on this worker (for the published
     * counters and to answer cluster-wide invokes). `BackendApp` wires this to
     * its `ServiceManager`.
     * @param {Function} provider
     */
    public setJobsProvider(provider: () => ClusterJob[]): void {
        this._jobsProvider = provider;
    }

    /**
     * ClusterPublishable — registry namespace.
     * @return {string}
     */
    public getNamespace(): string {
        return CLUSTER_JOBS_NAMESPACE;
    }

    /**
     * ClusterPublishable — this worker's job counters.
     * @return {ClusterJobsPublished}
     */
    public serialize(): ClusterJobsPublished {
        const jobs: Record<string, ClusterJobWorkerInfo> = {};

        for (const job of this._jobsProvider()) {
            jobs[job.getServiceName()] = ClusterJobCoordinator.describeJob(job);
        }

        return {jobs: jobs};
    }

    /**
     * Return the backing store.
     * @return {SharedStore}
     */
    public getStore(): SharedStore {
        return this._store;
    }

    /**
     * Return this coordinator's worker id.
     * @return {string}
     */
    public getWorkerId(): string {
        return this._workerId;
    }

    /**
     * Human-readable scope of the exclusivity guarantee.
     * @return {string}
     */
    public getScope(): 'cluster' | 'host' | 'custom' {
        if (this._store instanceof RedisSharedStore) {
            return 'cluster';
        }

        if (this._store instanceof IPCSharedStore) {
            return 'host';
        }

        return 'custom';
    }

    /**
     * Last measured clock skew (store clock − local clock) in ms, or null.
     * @return {number|null}
     */
    public getLastSkewMs(): number | null {
        return this._lastSkewMs;
    }

    /**
     * Start: log the exclusivity scope, run the first clock-skew check and
     * schedule the periodic one.
     */
    public async start(): Promise<void> {
        if (this._started) {
            return;
        }

        this._started = true;

        switch (this.getScope()) {
            case 'cluster':
                Logger.getLogger().info('ClusterJobCoordinator: cron exclusivity is cluster-wide (Redis).');
                break;

            case 'host':
                Logger.getLogger().info(
                    'ClusterJobCoordinator: cron exclusivity is host-local (IPC) — use a Redis sharedStore when running on multiple hosts.'
                );
                break;

            default:
                Logger.getLogger().info('ClusterJobCoordinator: cron exclusivity via custom SharedStore.');
        }

        await this._store.subscribe<InvokeRequest>(INVOKE_CHANNEL, this._onInvokeRequestBound);
        await this._store.subscribe<InvokeAck>(INVOKE_ACK_CHANNEL, this._onInvokeAckBound);

        await this.checkClockSkew();

        if (this._skewCheckIntervalMs > 0) {
            this._skewTimer = setInterval(() => {
                this.checkClockSkew().catch(() => undefined);
            }, this._skewCheckIntervalMs);
            this._skewTimer.unref();
        }
    }

    /**
     * Stop timers. Held leases are not released early — they expire by TTL,
     * which keeps the min-hold guarantee across a restart.
     */
    public async stop(): Promise<void> {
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

    /**
     * Compare the local clock with the store clock. Logs a warning when the
     * difference exceeds `skewWarnMs`. No-op for stores without a clock (IPC).
     * @return {number|null} skew in ms (store − local), or null
     */
    public async checkClockSkew(): Promise<number | null> {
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
                Logger.getLogger().warn(
                    `ClusterJobCoordinator: local clock differs from the shared store clock by ${skew} ms ` +
                    `(threshold ${this._skewWarnMs} ms). Sync the hosts via NTP, or raise the jobs' min-hold time.`
                );
            }

            return skew;
        } catch (err) {
            Logger.getLogger().warn('ClusterJobCoordinator: clock-skew check failed', err);
            return null;
        }
    }

    /**
     * Run `body` only if this worker gets the job's lease.
     *
     * @param {string} name job name
     * @param {Function} body the job body; must not throw (report via result)
     * @param {ClusterJobRunOptions} options
     * @return {ClusterJobRunOutcome}
     */
    public async runExclusive(
        name: string,
        body: () => Promise<ClusterJobBodyResult>,
        options?: ClusterJobRunOptions
    ): Promise<ClusterJobRunOutcome> {
        const ttlMs = options?.ttlMs ?? CLUSTER_JOB_DEFAULT_TTL_MS;
        const minHoldMs = Math.min(options?.minHoldMs ?? CLUSTER_JOB_DEFAULT_MIN_HOLD_MS, Math.floor(ttlMs / 2));
        const lease = this._store.createLease(ClusterJobCoordinator.lockKey(name), {ttlMs: ttlMs});

        let acquired: boolean;

        try {
            acquired = await lease.acquire();
        } catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: lock for job '${name}' failed — skipping this run`, err);
            return {outcome: 'skipped', reason: 'store-error'};
        }

        if (!acquired) {
            return {outcome: 'skipped', reason: 'locked'};
        }

        const startedAt = Date.now();

        try {
            options?.onStart?.();
        } catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: onStart of job '${name}' threw`, err);
        }

        const renewTimer = this._startRenew(name, lease, ttlMs);

        await this._writeState(name, {
            runningOn: this._workerId,
            runningSince: new Date(startedAt).toISOString()
        });

        let result: ClusterJobBodyResult;

        try {
            result = await body();
        } catch (err) {
            // body is not supposed to throw — record it anyway
            result = {ok: false, error: err instanceof Error ? err.message : String(err)};
        } finally {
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

        return {outcome: 'ran', ok: result.ok};
    }

    /**
     * Read the cluster-wide state of a job.
     * @param {string} name
     * @return {ClusterJobState|null}
     */
    public async getState(name: string): Promise<ClusterJobState | null> {
        return await this._store.get<ClusterJobState>(ClusterJobCoordinator.stateKey(name)) ?? null;
    }

    /**
     * Is the job's lease currently held by anyone?
     * @param {string} name
     * @return {boolean}
     */
    public async isLocked(name: string): Promise<boolean> {
        return this._store.has(ClusterJobCoordinator.lockKey(name));
    }

    /**
     * Run a job now, once cluster-wide, on whichever worker has it. Every
     * worker with the job tries `runManually()` (which honors the lock for
     * exclusive jobs) and answers; the first `started` wins. Non-exclusive
     * jobs start on every worker that has them.
     *
     * Resolves as soon as a worker started the run (not when it finished),
     * when every known holder answered, or after `invokeTimeoutMs`.
     *
     * @param {string} name
     * @param {number} timeoutMs
     * @return {ClusterJobInvokeResult}
     */
    public async invoke(name: string, timeoutMs: number = this._invokeTimeoutMs): Promise<ClusterJobInvokeResult> {
        const requestId = randomUUID();
        const expected = await this._workersWithJob(name);
        const acks = new Map<string, InvokeAck['result']>();

        const decided = new Promise<'started' | 'final'>((resolve) => {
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
            await this._store.publish<InvokeRequest>(INVOKE_CHANNEL, {
                requestId: requestId,
                name: name,
                from: this._workerId
            });

            await decided;
        } finally {
            this._pendingInvokes.delete(requestId);
        }

        for (const [workerId, result] of acks) {
            if (result === 'started') {
                return {status: 'started', workerId: workerId};
            }
        }

        if ([...acks.values()].includes('busy')) {
            const state = await this.getState(name).catch(() => null);
            return {status: 'busy', runningOn: state?.runningOn ?? null};
        }

        return {status: 'not-found'};
    }

    /**
     * Cluster-wide view of all jobs: per-worker counters (from the registry)
     * merged with the shared state and the lock. Without a registry, only
     * this worker's jobs are listed.
     * @return {ClusterJobInfo[]}
     */
    public async getClusterJobs(): Promise<ClusterJobInfo[]> {
        const registry = this._getRegistry();
        const published: Record<string, ClusterJobsPublished> = registry
            ? await registry.queryAll<ClusterJobsPublished>(CLUSTER_JOBS_NAMESPACE)
            : {[this._workerId]: this.serialize()};

        // always include this worker's live view (the registry may lag one heartbeat)
        published[this._workerId] = this.serialize();

        const byName = new Map<string, Record<string, ClusterJobWorkerInfo>>();

        for (const [workerId, entry] of Object.entries(published)) {
            for (const [name, info] of Object.entries(entry?.jobs ?? {})) {
                const workers = byName.get(name) ?? {};
                workers[workerId] = info;
                byName.set(name, workers);
            }
        }

        const names = [...byName.keys()].sort();

        return Promise.all(names.map(async(name): Promise<ClusterJobInfo> => {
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

    /**
     * Answer an invoke request if this worker has the job.
     * @param {InvokeRequest} msg
     * @protected
     */
    protected async _onInvokeRequest(msg: InvokeRequest): Promise<void> {
        const job = this._jobsProvider().find((j) => j.getServiceName() === msg.name);

        if (!job) {
            return;
        }

        const ack = (result: InvokeAck['result']): void => {
            this._store.publish<InvokeAck>(INVOKE_ACK_CHANNEL, {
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

    /**
     * Workers that currently publish the job (empty when unknown).
     * @param {string} name
     * @return {Set<string>}
     * @protected
     */
    protected async _workersWithJob(name: string): Promise<Set<string>> {
        const registry = this._getRegistry();
        const workers = new Set<string>();

        if (this._jobsProvider().some((j) => j.getServiceName() === name)) {
            workers.add(this._workerId);
        }

        if (registry) {
            try {
                const all = await registry.queryAll<ClusterJobsPublished>(CLUSTER_JOBS_NAMESPACE);

                for (const [workerId, entry] of Object.entries(all)) {
                    if (entry?.jobs?.[name]) {
                        workers.add(workerId);
                    }
                }
            } catch {
                // registry unavailable → rely on the timeout
            }
        }

        return workers;
    }

    /**
     * Registry for the cluster-wide view.
     * @return {ClusterRegistry|null}
     * @protected
     */
    protected _getRegistry(): ClusterRegistry | null {
        if (this._explicitRegistry) {
            return this._explicitRegistry;
        }

        return ClusterRegistry.hasInstance() ? ClusterRegistry.getInstance() : null;
    }

    /**
     * Renew the lease every ttl/3 while the body runs.
     * @param {string} name
     * @param {ClusterLease} lease
     * @param {number} ttlMs
     * @return {NodeJS.Timeout}
     * @protected
     */
    protected _startRenew(name: string, lease: ClusterLease, ttlMs: number): NodeJS.Timeout {
        const timer = setInterval(() => {
            lease.renew().then((ok) => {
                if (!ok) {
                    Logger.getLogger().warn(
                        `ClusterJobCoordinator: lost the lock of job '${name}' while running — ` +
                        'another worker may start it before this run finishes.'
                    );
                }
            }).catch((err) => {
                Logger.getLogger().warn(`ClusterJobCoordinator: renewing the lock of job '${name}' failed`, err);
            });
        }, Math.max(1, Math.floor(ttlMs / 3)));

        timer.unref();

        return timer;
    }

    /**
     * Release the lease now, or after the remaining min-hold time.
     * @param {string} name
     * @param {ClusterLease} lease
     * @param {number} delayMs
     * @protected
     */
    protected _releaseAfterMinHold(name: string, lease: ClusterLease, delayMs: number): void {
        const release = (): void => {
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

    /**
     * Merge a patch into the job state. Failures are logged, never thrown —
     * state is informational and must not block the job.
     * @param {string} name
     * @param {Partial<ClusterJobState>} patch
     * @protected
     */
    protected async _writeState(name: string, patch: Partial<ClusterJobState>): Promise<void> {
        const key = ClusterJobCoordinator.stateKey(name);

        try {
            const current = await this._store.get<ClusterJobState>(key);
            const next: ClusterJobState = {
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
        } catch (err) {
            Logger.getLogger().warn(`ClusterJobCoordinator: writing state of job '${name}' failed`, err);
        }
    }

}