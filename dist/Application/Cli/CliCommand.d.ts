import { ServiceManager } from '../../Service/ServiceManager.js';
export type CliCommandContext = {
    args: string[];
    flags: Record<string, string | boolean>;
    serviceManager: ServiceManager;
};
export interface CliCommand {
    readonly name: string;
    readonly description?: string;
    readonly services?: string[];
    run(ctx: CliCommandContext): Promise<number | void>;
}
