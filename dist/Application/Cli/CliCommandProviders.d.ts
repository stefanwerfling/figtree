import { ProviderEntry } from 'figtree-schemas';
import { BaseProviders } from '../../Provider/BaseProviders.js';
import { CliCommand } from './CliCommand.js';
import { ICliCommandProvider } from './ICliCommandProvider.js';
export declare class CliCommandProviders extends BaseProviders<ProviderEntry, ICliCommandProvider> {
    constructor();
    getProvidersCommands(): Promise<CliCommand[]>;
}
