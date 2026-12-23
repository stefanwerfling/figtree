import { ConfigCluster } from 'figtree-schemas';
import { BackendApp } from './BackendApp.js';
import { BackendClusterRoles } from './BackendCluster.js';
export type BootstrapOptions = {
    configFile?: string;
    roles?: BackendClusterRoles | ((cluster: ConfigCluster) => BackendClusterRoles);
};
export type BootstrapResult = {
    start(): Promise<void>;
};
export declare const bootstrap: (appFactory: () => BackendApp<any, any>, options?: BootstrapOptions) => Promise<BootstrapResult>;
