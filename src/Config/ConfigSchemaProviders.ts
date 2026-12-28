import {ProviderEntry} from 'figtree-schemas';
import {BaseProviders} from '../Provider/BaseProviders.js';
import {ConfigSchemaProviderType} from './ConfigSchemaProviderType.js';
import {IConfigSchemaProvider} from './IConfigSchemaProvider.js';

/**
 * Collects the config schemas of all loaded plugins.
 */
export class ConfigSchemaProviders extends BaseProviders<ProviderEntry, IConfigSchemaProvider> {

    public constructor() {
        super(ConfigSchemaProviderType);
    }

}