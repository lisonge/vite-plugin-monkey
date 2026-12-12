import type {
  Userscript,
  GlobalDependency,
  ResourceDependency,
  CssInject,
  DependencyUrl,
  ImportDependency,
  NativeGlobalsSource,
} from './types.ts';
export interface NormalizedConfig {
  readonly entry: string;
  readonly userscript: Userscript;
  readonly project: Awaited<
    ReturnType<typeof import('../utils/pkg.ts').getProjectPkg>
  >;
  readonly devNamePrefix: string;
  readonly scriptFile: string;
  readonly metaFile?: string;
  readonly assetPublicPath?: string;
  readonly externalGlobals: Readonly<Record<string, GlobalDependency>>;
  readonly externalResources: Readonly<
    Record<
      string,
      ResourceDependency & Required<Pick<ResourceDependency, 'loader'>>
    >
  >;
  readonly externalImports: Readonly<
    Record<string, DependencyUrl | ImportDependency>
  >;
  readonly cssInject: CssInject;
  readonly nativeGlobals: readonly string[];
  readonly nativeGlobalsSource: NativeGlobalsSource;
}
