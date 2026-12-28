import {ProviderEntry} from 'figtree-schemas';
import {IProvider} from '../../../Provider/IProvider.js';

/**
 * OpenAPI additions a plugin contributes to the host's Swagger document.
 * The objects follow the OpenAPI 3 structure and are copied as given.
 */
export type SwaggerExtension = {

    /**
     * Tag definitions (`tags`), e.g. for the tags the plugin's routes use.
     */
    tags?: {name: string; description?: string; [key: string]: unknown;}[];

    /**
     * Additional servers (`servers`).
     */
    servers?: {url: string; description?: string; [key: string]: unknown;}[];

    /**
     * Security schemes (`components.securitySchemes`) by name.
     */
    securitySchemes?: Record<string, Record<string, unknown>>;

    /**
     * Global security requirements (`security`).
     */
    security?: Record<string, string[]>[];
};

/**
 * Interface for a swagger extension provider — a plugin adding tags, servers
 * and security schemes to the OpenAPI document served by `SwaggerUIRoute`.
 *
 * The host's own definitions win: a tag or server that already exists is not
 * added twice, and a security scheme name that is already taken is skipped.
 */
export interface ISwaggerExtensionProvider extends IProvider<ProviderEntry> {

    /**
     * Return the OpenAPI additions. May be sync or async.
     * @return {SwaggerExtension}
     */
    getSwaggerExtension(): SwaggerExtension | Promise<SwaggerExtension>;

}