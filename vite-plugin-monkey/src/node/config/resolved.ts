import type {
  Userscript,
  TransformMetadata,
  GlobalDependency,
  ImportDependency,
  ResourceDependency,
  NativeGlobalsOptions,
} from './types.ts';

export interface SharedConfig {
  readonly entry: string;
  readonly userscript: Userscript;
  readonly transformMetadata?: TransformMetadata;
  readonly project: Awaited<
    ReturnType<typeof import('../utils/pkg.ts').getProjectPkg>
  >;

  readonly autoImportGmApi: boolean;
  readonly nativeGlobals: Readonly<Required<NativeGlobalsOptions>>;
  readonly devNamePrefix: string;
}

export interface NormalizedConfig extends SharedConfig {
  readonly scriptFile: string;
  readonly metaFile?: string;
  readonly localFile?: string;

  readonly assetPublicPath?: string;
  readonly cssInject: string;

  readonly externalGlobals: Readonly<Record<string, GlobalDependency>>;
  readonly externalImports: Readonly<Record<string, ImportDependency>>;
  readonly externalResources: Readonly<Record<string, ResourceDependency>>;
}
