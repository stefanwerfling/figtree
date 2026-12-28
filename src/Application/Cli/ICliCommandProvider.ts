import {ProviderEntry} from 'figtree-schemas';
import {IProvider} from '../../Provider/IProvider.js';
import {CliCommand} from './CliCommand.js';

/**
 * Interface for a CLI command provider — a plugin contributing commands that
 * run inside the host app (config, plugins and the requested services
 * loaded) instead of the server start:
 *
 * `node app.js -- <command> <args...>`
 *
 * A command with the same name as a host command or an earlier plugin command
 * is skipped.
 */
export interface ICliCommandProvider extends IProvider<ProviderEntry> {

    /**
     * Return the commands. May be sync or async.
     * @return {CliCommand[]}
     */
    getCommands(): CliCommand[] | Promise<CliCommand[]>;

}