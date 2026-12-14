import type { DependencyUrl, DependencyUrlResolver } from './config/types.ts';
import { assertKnownKeys } from './config/validate.ts';

export interface NpmCdnOptions {
  /**
   * File path relative to the npm package root (cdnjs uses its library directory);
   * defaults to Vite resolution at build time.
   */
  path?: string;
}

// Keep helper metadata on the callback, which survives config cloning.
const cdnPaths = new WeakMap<DependencyUrlResolver, string>();
export const getNpmCdnPath = (url: DependencyUrl) =>
  typeof url === 'function' ? cdnPaths.get(url) : undefined;

function createNpmCdn(baseUrl: (name: string, version: string) => string) {
  function helper(options: NpmCdnOptions = {}): DependencyUrlResolver {
    assertKnownKeys(options, ['path'], 'npmCdn');
    const { path } = options;
    if (path !== undefined && typeof path !== 'string')
      throw new Error(
        '[plugin-monkey] npmCdn.path must be a package-relative file path',
      );
    const url: DependencyUrlResolver = ({ name, version, resolveName }) =>
      `${baseUrl(name, version)}/${path ?? resolveName}`;
    if (path !== undefined) cdnPaths.set(url, path);
    return url;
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
  ),
  npmmirror: createNpmCdn(
    (name, version) =>
      `https://registry.npmmirror.com/${name}/${version}/files`,
  ),
};
