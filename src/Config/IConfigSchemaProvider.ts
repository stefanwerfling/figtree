import {ProviderEntry} from 'figtree-schemas';
import {Schema} from 'vts';
import {IProvider} from '../Provider/IProvider.js';

/**
 * Interface for a config schema provider — a plugin that reads its own section
 * from the host's config file:
 *
 * ```json
 * {"plugin_config": {"my-plugin": {"apiUrl": "https://..."}}}
 * ```
 *
 * The config file is loaded before the plugins, so `Config.load()` sets the
 * `plugin_config` key aside and `BackendApp` validates each section right
 * after the plugins are loaded, before any plugin service, route or cron job
 * starts. An invalid section aborts the start, like an invalid host config.
 * Read the section with `Config.getInstance().getPluginConfig(key)`.
 */
export interface IConfigSchemaProvider extends IProvider<ProviderEntry> {

    /**
     * Key of the section below `plugin_config`.
     * @return {string}
     */
    getConfigKey(): string;

    /**
     * Schema the section must match.
     * @return {Schema}
     */
    getConfigSchema(): Schema<unknown>;

    /**
     * Whether the section must be present. Default false: a missing section is
     * not validated and the plugin uses its defaults.
     * @return {boolean}
     */
    isConfigRequired?(): boolean;

}