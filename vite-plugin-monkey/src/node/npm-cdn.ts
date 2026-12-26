import type {
  CdnLink,
  DependencyUrl,
  ImportDependency,
  ResourceLoader,
} from './config/types.ts';
import { assertKnownKeys } from './config/validate.ts';
import { scriptDataUrl } from './script-data-url.ts';

export interface NpmCdnOptions {
  /**
   * File path relative to the npm package root (cdnjs uses its library directory);
   * defaults to Vite resolution at build time.
   */
  path?: string;
  /** Global binding for externalGlobals, or resource name for externalResources. */
  name?: string;
  /** JavaScript to run immediately before this externalGlobals script. */
  before?: string;
  /** JavaScript to run immediately after this externalGlobals script. */
  after?: string;
  /**
   * externalImports defaults to false (native import). 'auto' may fetch the
   * module during the build to check it. true forces @resource caching.
   */
  resource?: ImportDependency['resource'];
  /** File loader for externalResources. */
  loader?: ResourceLoader;
}

type NpmCdnUrl<T> = T extends { before: string } | { after: string }
  ? DependencyUrl[]
  : Extract<keyof T, 'before' | 'after'> extends never
    ? CdnLink
    : CdnLink | DependencyUrl[];

function createNpmCdn(
  baseUrl: (name: string, version: string) => string,
  defaults: Pick<CdnLink, 'local'> = {},
) {
  function helper(): { url: CdnLink };
  function helper<T extends NpmCdnOptions>(
    options: T,
  ): Omit<T, 'path' | 'before' | 'after'> & { url: NpmCdnUrl<T> };
  function helper(options: NpmCdnOptions = {}) {
    assertKnownKeys(
      options,
      ['path', 'name', 'before', 'after', 'resource', 'loader'],
      'npmCdn',
    );
    const { path, before, after, ...dependency } = options;
    if (path !== undefined && typeof path !== 'string')
      throw new Error(
        '[plugin-monkey] npmCdn.path must be a package-relative file path',
      );
    for (const key of ['before', 'after'] as const)
      if (options[key] !== undefined && typeof options[key] !== 'string')
        throw new Error(
          `[plugin-monkey] npmCdn.${key} must be a JavaScript string`,
        );
    const url: CdnLink = {
      path,
      ...defaults,
      resolve({ name, version, resolveName }) {
        const file = (this ?? options).path ?? resolveName;
        return `${baseUrl(name, version)}/${file}`;
      },
    };
    if (before === undefined && after === undefined)
      return { ...dependency, url };
    const urls: DependencyUrl[] = [url];
    if (before !== undefined) urls.unshift(scriptDataUrl(before));
    if (after !== undefined) urls.push(scriptDataUrl(after));
    return { ...dependency, url: urls };
  }
  return helper;
}

export const npmCdn = {
  jsdelivr: createNpmCdn(
    (name, version) => `https://cdn.jsdelivr.net/npm/${name}@${version}`,
  ),
  unpkg: createNpmCdn(
    (name, version) => `https://unpkg.com/${name}@${version}`,
  ),
  jsdelivrFastly: createNpmCdn(
    (name, version) => `https://fastly.jsdelivr.net/npm/${name}@${version}`,
  ),
  cdnjs: createNpmCdn(
    (name, version) =>
      `https://cdnjs.cloudflare.com/ajax/libs/${name}/${version}`,
    { local: false },
  ),
  npmmirror: createNpmCdn(
    (name, version) =>
      `https://registry.npmmirror.com/${name}/${version}/files`,
  ),
};
