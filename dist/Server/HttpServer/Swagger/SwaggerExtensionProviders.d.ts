import { ProviderEntry } from 'figtree-schemas';
import { BaseProviders } from '../../../Provider/BaseProviders.js';
import { ISwaggerExtensionProvider, SwaggerExtension } from './ISwaggerExtensionProvider.js';
export declare class SwaggerExtensionProviders extends BaseProviders<ProviderEntry, ISwaggerExtensionProvider> {
    constructor();
    getProvidersExtensions(): Promise<SwaggerExtension[]>;
}
