import {ConfigOptions, DefaultArgs, SchemaDefaultArgs} from 'figtree-schemas';
import {Schema} from 'vts';
import {
    ACL,
    BackendApp,
    HttpService,
    PluginService,
    setupClusterRegistryFromConfig
} from 'figtree';
import {MyACLRbac} from '../ACL/MyACLRbac.js';
import {ExampleConfig} from '../Config/ExampleConfig.js';
import {ExampleRouteLoader} from '../Routes/ExampleRouteLoader.js';
import {HelloCronJob} from '../Services/HelloCronJob.js';
import {LocalCacheSweepJob} from '../Services/LocalCacheSweepJob.js';

export class ExampleBackend extends BackendApp<DefaultArgs, ConfigOptions> {

    public static NAME = 'example_cluster_backend';

    public constructor() {
        super(ExampleBackend.NAME);
    }

    protected override _getConfigInstance(): ExampleConfig {
        const config = ExampleConfig.getInstance();
        config.setAppName('example-cluster');

        return config;
    }

    protected override _getArgSchema(): Schema<DefaultArgs> | null {
        return SchemaDefaultArgs;
    }

    protected override async _initServices(): Promise<void> {
        // Auto-wires SharedStore + ClusterRegistry from `config.cluster.sharedStore`.
        // Returns null in single-process mode (config.cluster.enabled !== true).
        // BackendApp then also sets up the ClusterJobCoordinator on that store.
        await setupClusterRegistryFromConfig();

        ACL.getInstance().addController(new MyACLRbac());

        // Services every worker needs (DB pools, plugin loader, ...) — no role filter.
        this._serviceManager.add(new PluginService(ExampleBackend.NAME));

        // HTTP-only services — only registered on workers with WORKER_ROLE=http.
        this._serviceManager.add(new HttpService(ExampleRouteLoader), ['http']);

        // Cron-only services — only on workers with WORKER_ROLE=cron. Cluster-
        // exclusive by default: even with several cron workers (or hosts), each
        // tick runs exactly once.
        this._serviceManager.add(new HelloCronJob(), ['cron']);

        // Opt-out example: runs on every worker (no role filter, not exclusive).
        this._serviceManager.add(new LocalCacheSweepJob());
    }

}