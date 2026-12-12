import type { MonkeyUserScript } from '../metadata/index.ts';
import type { GrantType } from '../permissions/names.ts';
export type Grant = GrantType;
export type Awaitable<T> = T | Promise<T>;
export type Userscript = MonkeyUserScript;
export type CssInject = string | ((css: string) => void);
export type NativeGlobalsSource = 'iframe' | 'core-js-pure';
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
export interface ImportDependency {
  url: DependencyUrl;
  /** Cache a self-contained ESM file through @resource. */
  resource?: boolean;
}
export interface GlobalDependency {
  global: string;
  url: DependencyUrl | DependencyUrl[];
}
export type ResourceLoader = 'css' | 'json' | 'raw' | 'url';
export interface ResourceDependency {
  name?: string;
  url: DependencyUrl;
  /** Inferred from ?url or ?raw when omitted. */
  loader?: ResourceLoader;
}
export interface MonkeyOptions {
  entry: string;
  userscript?: Userscript;
  /** Development-only name prefix; defaults to '[dev] '. Use '' to disable. */
  devNamePrefix?: string;
  /** Output filename relative to outDir; defaults to the package name + '.user.js'. */
  scriptFile?: string;
  /** Emit metadata: true derives a .meta.js filename, a string sets it explicitly. */
  metaFile?: boolean | string;
  /** Absolute HTTP(S) asset directory for @resource output; omitted means inline. */
  assetPublicPath?: string;
  externalGlobals?: Record<string, GlobalDependency>;
  externalResources?: Record<string, ResourceDependency>;
  /** Build-only mappings for static and dynamic imports to native ESM URLs. */
  externalImports?: Record<string, DependencyUrl | ImportDependency>;
  /**
   * Replaces CSS injection in the built userscript. Defaults to GM_addStyle
   * when available, otherwise appends a style element to the document.
   * Supply an arrow function, a function expression or a callable JavaScript
   * expression string. Object method shorthand is unsupported.
   * Functions are serialized and cannot capture configuration variables.
   */
  cssInject?: CssInject;
  /** Replace unbound references with imports from a shared native-globals module. */
  nativeGlobals?: string[];
  /** Defaults to 'iframe'; 'core-js-pure' uses iframe for names without a compatible entry. */
  nativeGlobalsSource?: NativeGlobalsSource;
}
