import { ProviderEntry } from 'figtree-schemas';
import { IProvider } from '../../../Provider/IProvider.js';
export type SwaggerExtension = {
    tags?: {
        name: string;
        description?: string;
        [key: string]: unknown;
    }[];
    servers?: {
        url: string;
        description?: string;
        [key: string]: unknown;
    }[];
    securitySchemes?: Record<string, Record<string, unknown>>;
    security?: Record<string, string[]>[];
};
export interface ISwaggerExtensionProvider extends IProvider<ProviderEntry> {
    getSwaggerExtension(): SwaggerExtension | Promise<SwaggerExtension>;
}
