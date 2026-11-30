import type { MonkeyUserScript } from '../metadata/index.ts';
import type { GrantType } from '../permissions/names.ts';
export type Grant = GrantType;
export type Awaitable<T> = T | Promise<T>;
export type Userscript = MonkeyUserScript;
export interface DevOptions {
  namePrefix?: string;
}
export interface OutputOptions {
  script?: string;
  meta?: boolean | string;
}
export interface AssetsOptions {
  publicPath?: string;
}
export interface CssOptions {
  inject?: 'auto' | 'gm' | 'dom' | false;
}
export interface PackageContext {
  name: string;
  version: string;
  importName: string;
  /** Package-relative file selected by Vite, or the explicit npmCdn path. */
  resolveName: string;
}
export type DependencyUrlResolver = (
  context: PackageContext,
) => Awaitable<string>;
export type DependencyUrl = string | DependencyUrlResolver;
export interface GlobalDependency {
  global: string;
  urls: DependencyUrl[];
}
export type ResourceLoader = 'css' | 'json' | 'raw' | 'url';
export interface ResourceDependency {
  name?: string;
  url: DependencyUrl;
  loader: ResourceLoader;
}
export interface MonkeyOptions {
  entry: string;
  userscript?: Userscript;
  dev?: DevOptions;
  output?: OutputOptions;
  assets?: AssetsOptions;
  externalGlobals?: Record<string, GlobalDependency>;
  externalResources?: Record<string, ResourceDependency>;
  css?: CssOptions;
}
