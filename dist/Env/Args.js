export class Args {
    static COMMAND_SEPARATOR = '--';
    static getAppArgv() {
        const argv = process.argv.slice(2);
        const index = argv.indexOf(Args.COMMAND_SEPARATOR);
        return index === -1 ? argv : argv.slice(0, index);
    }
    static getCommandArgv() {
        const argv = process.argv.slice(2);
        const index = argv.indexOf(Args.COMMAND_SEPARATOR);
        return index === -1 ? null : argv.slice(index + 1);
    }
    static get(schema) {
        const args = {};
        const processArgs = Args.getAppArgv();
        processArgs.forEach((arg) => {
            if (arg.slice(0, 2) === '--') {
                const longArg = arg.split('=');
                const longArgFlag = longArg[0].slice(2, longArg[0].length);
                args[longArgFlag] = longArg.length > 1 ? longArg[1] : true;
            }
            else if (arg[0] === '-') {
                const flags = arg.slice(1, arg.length).split('');
                flags.forEach((flag) => {
                    args[flag] = true;
                });
            }
        });
        const errors = [];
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
//# sourceMappingURL=Args.js.map