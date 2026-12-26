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
export type NativeGlobalsSource = 'iframe' | 'polyfill';
export interface NativeGlobalsOptions {
  /** Global identifiers to replace. An empty list disables replacement. */
  names: readonly string[];
  /** Defaults to 'iframe'. 'polyfill' falls back to iframe for names without a compatible entry. */
  source?: NativeGlobalsSource;
}

/**
 * Use true to derive the filename from scriptFile or false to disable the file.
 * A fixed filename or synchronous callback result must be relative to build.outDir.
 */
export type AuxiliaryFile = boolean | string | ((scriptFile: string) => string);

/** A standalone browser callback or a JavaScript expression that evaluates to one. */
export type CssInject = ((this: void, css: string) => void) | string;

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
  /** Defaults to true. With resource: 'auto', set false to inspect the CDN file directly. */
  local?: boolean;
  /** Runs in Node.js when the build resolves this dependency. May return a Promise. */
  resolve: (context: PackageContext) => Awaitable<string>;
}
export type DependencyUrl = string | CdnLink;
export interface ImportDependency {
  url: DependencyUrl;
  name?: never;
  loader?: never;
  /**
   * Defaults to false. Import the URL at runtime without inspecting the module during the build.
   * true forces @resource caching and requires GM_getResourceText.
   * 'auto' inspects the local file or fetches the URL at build time, then caches
   * self-contained modules when GM_getResourceText is allowed.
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
  // Entry and metadata (dev and build)
  /** Userscript entry point, resolved relative to the Vite project root. */
  entry: string;
  /** Metadata shared by the development installer and build outputs. */
  userscript?: Userscript;
  /**
   * Runs in Node.js for each generated script header (serve, build, meta or local),
   * after grants and dependencies are collected. May be async. Return entries in
   * output order for automatic formatting, or the full comment string.
   */
  transformMetadata?: TransformMetadata;

  // Module transforms (dev and build)
  /** Import unbound GM APIs, userWindow and unsafeWindow from '$'. Defaults to false. */
  autoImportGmApi?: boolean;
  /** Replace unbound references with imports from a shared native-globals module. */
  nativeGlobals?: NativeGlobalsOptions;

  // Development server
  /** Development-only name prefix; defaults to '[dev] '. Use '' to disable. */
  devNamePrefix?: string;

  // Build outputs
  /**
   * Main script filename relative to outDir. Defaults to the package name + '.user.js'.
   * Preview lists this file alongside all *.user.js files found in outDir.
   */
  scriptFile?: string;
  /**
   * Omit or set to false to skip the metadata file. Set to true to derive a
   * .meta.js filename, or provide a fixed filename or a synchronous callback.
   * The callback runs in Node.js once per build configuration, including watch
   * setup. It receives scriptFile and returns a non-empty filename, both relative to outDir.
   */
  metaFile?: AuxiliaryFile;
  /**
   * Local installer for watch builds that write to disk. Defaults to true,
   * deriving a .local.user.js filename from scriptFile. Set to false to skip it.
   * A filename or synchronous callback works as for metaFile, relative to outDir.
   * The callback runs in Node.js once at watch setup when writing to disk.
   */
  localFile?: AuxiliaryFile;

  // Build assets and styles
  /** Absolute HTTP(S) asset directory for @resource output; omitted means inline. */
  assetPublicPath?: string;
  /**
   * Replaces CSS injection in the built userscript. Defaults to GM_addStyle
   * when available, otherwise appends a style element to the document.
   * Use a method such as `cssInject(css) { ... }`, an arrow function, a function
   * expression or a string such as `'window.injectStyle'`.
   * The browser runs the serialized callback without the config object or its
   * closure. Return values (including promises) are ignored. Generators are invalid.
   */
  cssInject?: CssInject;

  // External dependencies (build only)
  /** Map imports to globals provided by @require scripts in the main thread. */
  externalGlobals?: Record<string, GlobalDependency>;
  /**
   * Build-only mappings for static and dynamic imports to native ESM URLs.
   * By default, the browser imports the URL directly. Set resource to 'auto'
   * to inspect modules at build time or true to force @resource caching.
   * If a name also appears in externalGlobals, only Workers use its ESM URL.
   */
  externalImports?: Record<string, ImportDependency>;
  /** Map exact import specifiers to @resource entries and their loaders. */
  externalResources?: Record<string, ResourceDependency>;
}
