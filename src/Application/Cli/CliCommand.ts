import {ServiceManager} from '../../Service/ServiceManager.js';

/**
 * Input of a CLI command run: `node app.js -- <name> <args...> --flag=value -x`
 */
export type CliCommandContext = {

    /**
     * Positional arguments after the command name
     */
    args: string[];

    /**
     * `--name=value` → `{name: 'value'}`, `--force` / `-f` → `{force: true}` / `{f: true}`
     */
    flags: Record<string, string | boolean>;

    /**
     * Service manager of the app; the services listed in `CliCommand.services`
     * are started.
     */
    serviceManager: ServiceManager;
};

/**
 * A command of the host app, run instead of the server start, e.g. for
 * maintenance (`user:create`, `cache:clear`, `import:csv`).
 */
export interface CliCommand {

    /**
     * Command name, e.g. `user:create`
     */
    readonly name: string;

    /**
     * One-line description for `-- help`
     */
    readonly description?: string;

    /**
     * Names of the services the command needs (e.g. `['mariadb']`). They are
     * started together with their dependencies before `run()` and stopped
     * afterwards. Default: none.
     */
    readonly services?: string[];

    /**
     * Run the command. The return value is the process exit code (default 0);
     * a thrown error gives exit code 1.
     * @param {CliCommandContext} ctx
     * @return {Promise<number|void>}
     */
    run(ctx: CliCommandContext): Promise<number | void>;

}