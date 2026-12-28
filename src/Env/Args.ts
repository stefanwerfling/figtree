import {Schema, SchemaErrors} from 'vts';

/**
 * Args
 */
export class Args {

    /**
     * Separator between the app's own arguments and a CLI command:
     * `node app.js --config=c.json -- user:create --name=bob`
     */
    public static readonly COMMAND_SEPARATOR = '--';

    /**
     * Arguments of the app itself (everything before the command separator)
     * @return {string[]}
     */
    public static getAppArgv(): string[] {
        const argv = process.argv.slice(2);
        const index = argv.indexOf(Args.COMMAND_SEPARATOR);

        return index === -1 ? argv : argv.slice(0, index);
    }

    /**
     * Arguments after the command separator, or null when there is none
     * @return {string[]|null}
     */
    public static getCommandArgv(): string[] | null {
        const argv = process.argv.slice(2);
        const index = argv.indexOf(Args.COMMAND_SEPARATOR);

        return index === -1 ? null : argv.slice(index + 1);
    }

    /**
     * Return the process args by Schema
     * @param {Schema<T>} schema
     * @template T
     * @return {T}
     */
    public static get<T>(schema: Schema<T>): T {
        const args: { [key: string]: string | boolean; } = {};

        const processArgs = Args.getAppArgv();

        processArgs.forEach((arg) => {
            if (arg.slice(0, 2) === '--') {
                const longArg = arg.split('=');
                const longArgFlag = longArg[0].slice(2, longArg[0].length);

                args[longArgFlag] = longArg.length > 1 ? longArg[1] : true;
            } else if (arg[0] === '-') {
                const flags = arg.slice(1, arg.length).split('');

                flags.forEach((flag) => {
                    args[flag] = true;
                });
            }
        });

        const errors: SchemaErrors = [];

        if (!schema.validate(args, errors)) {
            console.log('Args::get: Config arguments error:');

            for (const error of errors) {
                console.log(`Args::get: - ${error}`);
            }

            process.exit(1);
        }

        return args;
    }

}