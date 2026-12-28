import { ProviderEntry } from 'figtree-schemas';
import { IProvider } from '../../Provider/IProvider.js';
import { CliCommand } from './CliCommand.js';
export interface ICliCommandProvider extends IProvider<ProviderEntry> {
    getCommands(): CliCommand[] | Promise<CliCommand[]>;
}
