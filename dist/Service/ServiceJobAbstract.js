import { ServiceStatus, ServiceType } from 'figtree-schemas';
import { CLUSTER_JOB_DEFAULT_MIN_HOLD_MS, CLUSTER_JOB_DEFAULT_TTL_MS, ClusterJobCoordinator } from '../Cluster/ClusterJobCoordinator.js';
import { CronScheduler } from '../Utils/Cron/CronScheduler.js';
import { ServiceAbstract } from './ServiceAbstract.js';
export class ServiceJobAbstract extends ServiceAbstract {
    _scheduler = null;
    _lastRun = null;
    _cron = '*/15 * * * *';
    _type = ServiceType.scheduler;
    _statusScheduler = ServiceStatus.None;
    _inProcessScheduler = false;
    _lastSuccessAt = null;
    _lastDurationMs = null;
    _runCount = 0;
    _failCount = 0;
    _skipCount = 0;
    _clusterExclusive = true;
    _clusterLockTtlMs = CLUSTER_JOB_DEFAULT_TTL_MS;
    _clusterLockMinHoldMs = CLUSTER_JOB_DEFAULT_MIN_HOLD_MS;
    constructor(serviceName, serviceDependencies) {
        super(serviceName, serviceDependencies);
    }
    isProcessScheduler() {
        return this._inProcessScheduler;
    }
    getStatusScheduler() {
        return this._statusScheduler;
    }
    async start() {
        this._inProcess = true;
        this._status = ServiceStatus.Progress;
        if (this._scheduler) {
            this._scheduler.cancel();
        }
        this._inProcessScheduler = false;
        this._statusScheduler = ServiceStatus.None;
        this._lastRun = null;
        this._lastSuccessAt = null;
        this._lastDurationMs = null;
        this._runCount = 0;
        this._failCount = 0;
        this._skipCount = 0;
        try {
            this._scheduler = new CronScheduler(this._cron, async (fireDate) => {
                await this._runTick(fireDate);
            });
        }
        catch (err) {
            this._scheduler = null;
            this._status = ServiceStatus.Error;
            this._inProcess = false;
            throw err;
        }
        this._status = ServiceStatus.Success;
        this._inProcess = false;
    }
    async _runTick(fireDate, onStart) {
        const coordinator = this._getClusterCoordinator();
        if (coordinator === null || !this._clusterExclusive) {
            onStart?.();
            const result = await this._executeTracked();
            return { outcome: 'ran', ok: result.ok };
        }
        const outcome = await coordinator.runExclusive(this.getServiceName(), () => this._executeTracked(), {
            ttlMs: this._clusterLockTtlMs,
            minHoldMs: this._effectiveMinHoldMs(fireDate),
            onStart: onStart
        });
        if (outcome.outcome === 'skipped') {
            this._skipCount += 1;
            this.getLogger().debug(`Service '${this.getServiceName()}' tick skipped (${outcome.reason}) — runs on another worker`);
        }
        return outcome;
    }
    async runManually(onStart) {
        if (this._scheduler === null) {
            return null;
        }
        return this._runTick(undefined, onStart);
    }
    _getClusterCoordinator() {
        return ClusterJobCoordinator.hasInstance() ? ClusterJobCoordinator.getInstance() : null;
    }
    _effectiveMinHoldMs(fireDate) {
        const next = this.getNextRun();
        if (fireDate && next) {
            const periodMs = next.getTime() - fireDate.getTime();
            if (periodMs > 0) {
                return Math.min(this._clusterLockMinHoldMs, Math.floor(periodMs / 2));
            }
        }
        return this._clusterLockMinHoldMs;
    }
    async _executeTracked() {
        const tickStart = Date.now();
        this._lastRun = new Date();
        this._inProcessScheduler = true;
        this._statusScheduler = ServiceStatus.Progress;
        this._runCount += 1;
        try {
            await this._execute();
            this._statusScheduler = ServiceStatus.Success;
            this._statusMsg = '';
            this._lastSuccessAt = new Date();
            return { ok: true };
        }
        catch (e) {
            this._statusScheduler = ServiceStatus.Error;
            this._failCount += 1;
            const msg = e instanceof Error ? e.message || 'Unknown error' : 'Unknown error';
            this._statusMsg = msg;
            this.getLogger().error(`Service '${this.getServiceName()}' scheduled run failed: ${msg}`, e);
            return { ok: false, error: msg };
        }
        finally {
            this._lastDurationMs = Date.now() - tickStart;
            this._inProcessScheduler = false;
        }
    }
    async stop(forced = false) {
        if (this._scheduler) {
            this._scheduler.cancel();
            this._scheduler = null;
        }
        this._inProcess = false;
        this._status = forced ? ServiceStatus.None : this._status;
    }
    async reload() {
        await this.stop();
        await this.start();
    }
    async changeSchedule(cronExpression) {
        this._cron = cronExpression;
        await this.reload();
    }
    getLastRun() {
        return this._lastRun;
    }
    getLastSuccessAt() {
        return this._lastSuccessAt;
    }
    getNextRun() {
        return this._scheduler?.nextInvocation() ?? null;
    }
    getLastDurationMs() {
        return this._lastDurationMs;
    }
    getRunCount() {
        return this._runCount;
    }
    getFailCount() {
        return this._failCount;
    }
    getSkipCount() {
        return this._skipCount;
    }
    isClusterExclusive() {
        return this._clusterExclusive;
    }
    getCron() {
        return this._cron;
    }
    static buildCron({ minute = '*', hour = '*', day = '*' }) {
        return `${minute} ${hour} ${day} * *`;
    }
    async invoke() {
        if (this._scheduler === null) {
            this.getLogger().error(`Service '${this.getServiceName()}' is not running — start the service before invoking`);
            return;
        }
        this.getLogger().info(`Job ${this.getServiceName()} invoked manually`);
        this._runTick().catch((err) => {
            this.getLogger().error(`Job ${this.getServiceName()} manual run failed`, err);
        });
    }
}
//# sourceMappingURL=ServiceJobAbstract.js.map