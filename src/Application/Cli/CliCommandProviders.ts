import {ProviderEntry} from 'figtree-schemas';
import {Logger} from '../../Logger/Logger.js';
import {BaseProviders} from '../../Provider/BaseProviders.js';
import {CliCommand} from './CliCommand.js';
import {CliCommandProviderType} from './CliCommandProviderType.js';
import {ICliCommandProvider} from './ICliCommandProvider.js';

/**
 * Collects CLI commands from all loaded plugins.
 */
export class CliCommandProviders extends BaseProviders<ProviderEntry, ICliCommandProvider> {

    public constructor() {
        super(CliCommandProviderType);
    }

    /**
     * Return the flattened list of commands of every registered provider, in
     * provider registration order. A provider that throws is logged and skipped.
     * @return {CliCommand[]}
     */
    public async getProvidersCommands(): Promise<CliCommand[]> {
        const providers = await this.getProviders();
        const lists = await Promise.all(providers.map(async(provider) => {
            try {
                return await provider.getCommands();
            } catch (err) {
                Logger.getLogger().warn('CliCommandProviders::getProvidersCommands: skipping provider "%s"', provider.getName(), err);
                return [];
            }
        }));

        return lists.flat();
    }

}