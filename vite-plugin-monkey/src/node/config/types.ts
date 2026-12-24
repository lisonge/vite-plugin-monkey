import type { MonkeyUserScript } from '../metadata/index.ts';
import type { GrantType } from '../permissions/names.ts';
export type Grant = GrantType;
export type GrantValue = 'none' | Grant[];
export type Awaitable<T> = T | Promise<T>;
export type Userscript = MonkeyUserScript;
/** A metadata key without @, followed by zero or more unpadded values. */
export type MetadataEntry = [key: string, ...values: string[]];
export interface MetadataContext {
  target: 'serve' | 'build' | 'meta' | 'local';
  /** Sorted entries for this output, including collected dependencies and grants. */
  entries: MetadataEntry[];
}
export type TransformMetadata = (
  context: MetadataContext,
) => Awaitable<MetadataEntry[] | string>;
export type CssInject = string | ((css: string) => void);
export type NativeGlobalsSource = 'iframe' | 'polyfill';
export interface NativeGlobalsOptions {
  /** Global identifiers to replace. An empty list disables replacement. */
  names: readonly string[];
  /** Defaults to 'iframe'. 'polyfill' falls back to iframe for names without a compatible entry. */
  source?: NativeGlobalsSource;
}
export interface PackageContext {
  name: string;
  version: string;
  importName: string;
  /** Package-relative file selected by Vite, or the explicit npmCdn path. */
  resolveName: string;
}
export interface CdnLink {
  /** Package-relative file, or the entry resolved by Vite when omitted. */
  path?: string;
  /** Defaults to true. Set to false if the CDN file differs from the local npm package file. */
  local?: boolean;
  resolve: (context: PackageContext) => Awaitable<string>;
}
export type DependencyUrl = string | CdnLink;
export interface ImportDependency {
  url: DependencyUrl;
  name?: never;
  loader?: never;
  /**
   * Defaults to 'auto': inspect the local package file or fetch the URL if missing.
   * Cache self-contained modules through @resource when GM_getResourceText is allowed.
   * true requires that grant and forces caching. false skips inspection and caching.
   */
  resource?: boolean | 'auto';
}
export interface GlobalDependency {
  /** Global variable name or dotted path, e.g. 'Vue' or 'window.Vue'. */
  name: string;
  url: DependencyUrl | DependencyUrl[];
  resource?: never;
  loader?: never;
}
export type ResourceLoader = 'css' | 'json' | 'raw' | 'url';
export interface ResourceDependency {
  name?: string;
  url: DependencyUrl;
  resource?: never;
  /** Inferred from ?url or ?raw, then from .css (?inline returns text), .json or Vite's assetsInclude (url). */
  loader?: ResourceLoader;
}
export interface MonkeyOptions {
  entry: string;
  userscript?: Userscript;
  /** Return entries in output order for automatic formatting, or the full comment string. */
  transformMetadata?: TransformMetadata;
  /** Development-only name prefix; defaults to '[dev] '. Use '' to disable. */
  devNamePrefix?: string;
  /** Output filename relative to outDir; defaults to the package name + '.user.js'. */
  scriptFile?: string;
  /**
   * Omit or set to false to skip the metadata file. Set to true to derive a
   * .meta.js filename, or provide a fixed filename or a synchronous callback.
   * The callback receives the resolved scriptFile relative to outDir and
   * must return a non-empty filename relative to outDir.
   */
  metaFile?: boolean | string | ((scriptFile: string) => string);
  /**
   * Local installer for watch builds that write to disk. Defaults to true,
   * deriving a .local.user.js filename from scriptFile. Set to false to skip it.
   * A filename or synchronous callback works as for metaFile, relative to outDir.
   */
  localFile?: boolean | string | ((scriptFile: string) => string);
  /** Absolute HTTP(S) asset directory for @resource output; omitted means inline. */
  assetPublicPath?: string;
  externalGlobals?: Record<string, GlobalDependency>;
  externalResources?: Record<string, ResourceDependency>;
  /**
   * Build-only mappings for static and dynamic imports to native ESM URLs.
   * If a name also appears in externalGlobals, only Workers use its ESM URL.
   */
  externalImports?: Record<string, ImportDependency>;
  /**
   * Replaces CSS injection in the built userscript. Defaults to GM_addStyle
   * when available, otherwise appends a style element to the document.
   * Supply an arrow function, a function expression or a callable JavaScript
   * expression string. Object method shorthand is unsupported.
   * Functions are serialized and cannot capture configuration variables.
   */
  cssInject?: CssInject;
  /** Import unbound GM APIs, userWindow and unsafeWindow from '$'. Defaults to false. */
  autoImportGmApi?: boolean;
  /** Replace unbound references with imports from a shared native-globals module. */
  nativeGlobals?: NativeGlobalsOptions;
}
