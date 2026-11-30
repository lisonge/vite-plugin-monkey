import type {
  DependencyUrl,
  DependencyUrlResolver,
  GlobalDependency,
  ResourceDependency,
  ResourceLoader,
} from './config/types.ts';
import { keys } from './config/validate.ts';

interface CdnOptions {
  /**
   * File path relative to the npm package root (cdnjs uses its library directory);
   * defaults to Vite resolution at build time.
   */
  path?: string;
}

type GlobalOptions = CdnOptions & { global: string; loader?: never };
type ResourceOptions = CdnOptions & { loader: ResourceLoader; global?: never };
export type NpmCdnOptions = GlobalOptions | ResourceOptions;

// Keep helper metadata on the callback, which survives config cloning.
const cdnPaths = new WeakMap<DependencyUrlResolver, string>();
export const getNpmCdnPath = (url: DependencyUrl) =>
  typeof url === 'function' ? cdnPaths.get(url) : undefined;

function createNpmCdn(baseUrl: (name: string, version: string) => string) {
  function helper(options: GlobalOptions): GlobalDependency;
  function helper(options: ResourceOptions): ResourceDependency;
  function helper(
    options: NpmCdnOptions,
  ): GlobalDependency | ResourceDependency;
  function helper(
    options: NpmCdnOptions,
  ): GlobalDependency | ResourceDependency {
    keys(options, ['global', 'loader', 'path'], 'npmCdn');
    if (
      !options ||
      (options.global !== undefined) === (options.loader !== undefined)
    )
      throw new Error(
        '[monkey] npmCdn requires exactly one of global or loader',
      );
    const { path } = options;
    if (path !== undefined && typeof path !== 'string')
      throw new Error(
        '[monkey] npmCdn.path must be a package-relative file path',
      );
    const url: DependencyUrlResolver = ({ name, version, resolveName }) =>
      `${baseUrl(name, version)}/${path ?? resolveName}`;
    if (path !== undefined) cdnPaths.set(url, path);
    return options.global !== undefined
      ? { global: options.global, urls: [url] }
      : { loader: options.loader, url };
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
