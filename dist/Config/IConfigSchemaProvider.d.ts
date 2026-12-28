import { ProviderEntry } from 'figtree-schemas';
import { Schema } from 'vts';
import { IProvider } from '../Provider/IProvider.js';
export interface IConfigSchemaProvider extends IProvider<ProviderEntry> {
    getConfigKey(): string;
    getConfigSchema(): Schema<unknown>;
    isConfigRequired?(): boolean;
}
