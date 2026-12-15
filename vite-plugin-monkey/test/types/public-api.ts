import '../../style.d.ts';
import { expectTypeOf } from 'vitest';
import createStyle from './fixture.css?style';
expectTypeOf(createStyle).toEqualTypeOf<() => HTMLStyleElement>();
monkey({ entry: 'main.ts', userscript: { grant: ['GM_getValue'] } });
monkey({ entry: 'main.ts', userscript: { grant: 'none' } });
monkey({
  entry: 'main.ts',
  userscript: {
    grant(grants) {
      expectTypeOf(grants).toEqualTypeOf<Grant[]>();
      return grants.length ? [...grants, 'GM_notification'] : 'none';
    },
  },
});
monkey({
  entry: 'main.ts',
  userscript: { grant: (grants) => [...grants, 'GM_getValue'] },
});
// @ts-expect-error a grant callback must return a value
monkey({ entry: 'main.ts', userscript: { grant: () => undefined } });
// @ts-expect-error callbacks are synchronous
monkey({ entry: 'main.ts', userscript: { grant: async () => [] } });
// @ts-expect-error only supported grants can be returned
monkey({ entry: 'main.ts', userscript: { grant: () => ['invalid'] } });
// @ts-expect-error grant does not accept a single API name
monkey({ entry: 'main.ts', userscript: { grant: 'GM_getValue' } });
// @ts-expect-error permissions was removed
monkey({ entry: 'main.ts', permissions: { mode: 'detect' } });
// @ts-expect-error development has no separate grant override
monkey({ entry: 'main.ts', dev: { grant: [] } });
// @ts-expect-error dynamic metadata belongs in the outer Vite configuration
monkey({ entry: 'main.ts', userscript: () => ({ name: 'Dynamic' }) });
import monkey from '../../src/node/index.ts';
import type { Grant, MonkeyOptions } from '../../src/node/index.ts';
import type {
  NativeGlobalsOptions,
  NativeGlobalsSource,
} from '../../src/node/index.ts';
expectTypeOf<NativeGlobalsSource>().toEqualTypeOf<'iframe' | 'polyfill'>();
expectTypeOf<MonkeyOptions['nativeGlobals']>().toEqualTypeOf<
  NativeGlobalsOptions | undefined
>();
monkey({ entry: 'main.ts', autoImportGmApi: true });
// @ts-expect-error autoImportGmApi accepts a boolean
monkey({ entry: 'main.ts', autoImportGmApi: ['GM_getValue'] });
const names = ['Map', 'XMLHttpRequest'] as const;
monkey({ entry: 'main.ts', nativeGlobals: { names } });
monkey({
  entry: 'main.ts',
  nativeGlobals: { names, source: 'polyfill' },
});
// @ts-expect-error the array shorthand was removed
monkey({ entry: 'main.ts', nativeGlobals: ['Map'] });
// @ts-expect-error source belongs inside nativeGlobals
monkey({ entry: 'main.ts', nativeGlobalsSource: 'iframe' });
// @ts-expect-error names is required
monkey({ entry: 'main.ts', nativeGlobals: { source: 'iframe' } });
// @ts-expect-error names must be a list
monkey({ entry: 'main.ts', nativeGlobals: { names: 'Map' } });
// @ts-expect-error package names are invalid sources
monkey({ entry: 'main.ts', nativeGlobals: { names, source: 'core-js-pure' } });
import type { GM } from '$';
import type { Plugin } from 'vite';
import type { InlinePreset } from 'unimport';
import {
  npmCdn,
  scriptDataUrl,
  gmAutoImportPreset,
} from '../../src/node/index.ts';
import type {
  CssInject,
  MetadataContext,
  MetadataEntry,
  TransformMetadata,
  GlobalDependency,
  ResourceDependency,
  ResourceLoader,
  NpmCdnOptions,
  GmAutoImportPreset,
  DependencyUrl,
  DependencyUrlResolver,
  ImportDependency,
} from '../../src/node/index.ts';
expectTypeOf<
  NonNullable<MonkeyOptions['transformMetadata']>
>().toEqualTypeOf<TransformMetadata>();
monkey({
  entry: 'main.ts',
  transformMetadata(context) {
    expectTypeOf(context).toEqualTypeOf<MetadataContext>();
    expectTypeOf(context.target).toEqualTypeOf<
      'serve' | 'build' | 'meta' | 'local'
    >();
    expectTypeOf(context.entries).toEqualTypeOf<MetadataEntry[]>();
    return [...context.entries, ['noframes'], ['custom', 'hello']];
  },
});
monkey({ entry: 'main.ts', transformMetadata: async () => '// custom' });
monkey({
  entry: 'main.ts',
  // @ts-expect-error transforms must return the entries or a complete string
  transformMetadata({ entries }) {
    entries.reverse();
  },
});
// @ts-expect-error entries must have a key
monkey({ entry: 'main.ts', transformMetadata: () => [[]] });
// @ts-expect-error select a CDN method; the namespace itself is not callable
npmCdn();
for (const cdn of [
  npmCdn.jsdelivr,
  npmCdn.unpkg,
  npmCdn.jsdelivrFastly,
  npmCdn.cdnjs,
  npmCdn.npmmirror,
]) {
  expectTypeOf(cdn({})).toEqualTypeOf<DependencyUrlResolver>();
  expectTypeOf(
    cdn({ path: 'dist/browser.js' }),
  ).toEqualTypeOf<DependencyUrlResolver>();
  expectTypeOf(cdn()).toEqualTypeOf<DependencyUrlResolver>();
  const resolve = (options: NpmCdnOptions) => cdn(options);
  expectTypeOf(resolve).returns.toEqualTypeOf<DependencyUrlResolver>();
  // @ts-expect-error configure the global name on the dependency
  cdn({ name: 'Library' });
  // @ts-expect-error configure loader on the dependency, not the URL helper
  cdn({ loader: 'raw' });
  // @ts-expect-error select the CDN through the method, not an option
  cdn({ provider: 'unpkg' });
}
expectTypeOf<ResourceLoader>().toEqualTypeOf<'css' | 'json' | 'raw' | 'url'>();
// @ts-expect-error custom resource loader modules were removed
npmCdn.jsdelivr({ loader: { entry: './loader.ts' } });
const resourceWithModuleLoader = {
  url: 'https://example.test/data',
  loader: { entry: './loader.ts' },
};
monkey({
  entry: 'main.ts',
  // @ts-expect-error full dependency objects also accept built-in loaders only
  externalResources: { data: resourceWithModuleLoader },
});
const resolveCdn = (options: NpmCdnOptions) => npmCdn.jsdelivr(options);
expectTypeOf(resolveCdn).returns.toEqualTypeOf<DependencyUrlResolver>();
expectTypeOf<
  NonNullable<MonkeyOptions['externalGlobals']>[string]
>().toEqualTypeOf<GlobalDependency>();
expectTypeOf<
  NonNullable<MonkeyOptions['externalResources']>[string]
>().toEqualTypeOf<ResourceDependency>();
// @ts-expect-error the mixed dependency type was removed
import type { Dependency } from '../../src/node/index.ts';
expectTypeOf<Dependency>();
expectTypeOf<
  NonNullable<MonkeyOptions['externalImports']>[string]
>().toEqualTypeOf<ImportDependency>();
expectTypeOf<ImportDependency['url']>().toEqualTypeOf<DependencyUrl>();
monkey({
  entry: 'main.ts',
  externalImports: {
    vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) },
    direct: { url: 'https://example.test/module.js' },
    cached: {
      url: npmCdn.jsdelivr({ path: 'dist/browser.js' }),
      resource: true,
    },
    remote: { url: 'https://example.test/module.js', resource: false },
    custom: {
      url: async ({ name, version }) =>
        `https://example.test/${name}@${version}/index.js`,
    },
    // @ts-expect-error fixed URLs belong in the url field
    bareUrl: 'https://example.test/module.js',
    // @ts-expect-error URL resolvers belong in the url field
    bareResolver: npmCdn.jsdelivr(),
  },
});
monkey({
  entry: 'main.ts',
  // @ts-expect-error native imports do not use global bindings
  externalImports: { vue: { name: 'Vue', url: npmCdn.jsdelivr() } },
});
monkey({
  entry: 'main.ts',
  // @ts-expect-error native imports do not use resource loaders
  externalImports: { css: { loader: 'css', url: npmCdn.jsdelivr() } },
});
// @ts-expect-error a resolver requires the complete package context
npmCdn.jsdelivr()({ name: 'vue' });
expectTypeOf<Parameters<typeof gmAutoImportPreset>>().toEqualTypeOf<[]>();
expectTypeOf(gmAutoImportPreset()).toEqualTypeOf<GmAutoImportPreset>();
expectTypeOf(gmAutoImportPreset()).toExtend<InlinePreset>();
scriptDataUrl((value: number) => value + 1, 2);
// @ts-expect-error serialized arguments must match the function parameters
scriptDataUrl((value: number) => value + 1, '2');
// @ts-expect-error old utility namespace is removed
import { util } from '../../src/node/index.ts';
// @ts-expect-error old CDN namespace is removed
import { cdn } from '../../src/node/index.ts';
// @ts-expect-error old option name is removed
import type { MonkeyOption } from '../../src/node/index.ts';
void util;
void cdn;
expectTypeOf<MonkeyOption>();
expectTypeOf(monkey).returns.toEqualTypeOf<Plugin[]>();

expectTypeOf<ReturnType<typeof GM.getValue<number>>>().toEqualTypeOf<
  Promise<number>
>();
const option: MonkeyOptions = {
  entry: 'src/main.ts',
  userscript: {
    name: { '': 'Example', 'zh-CN': '示例' },
    match: ['https://example.test/*'],
    'top-level-await': true,
    tag: ['tools'],
    compatible: ['chrome', 'firefox'],
    incompatible: 'safari',
    installURL: 'https://example.test/install.user.js',
  },
  assetPublicPath: 'https://example.test/releases/',
  externalGlobals: {
    vue: {
      name: 'Vue',
      url: 'https://example.test/vue.js',
    },
  },
  externalResources: {
    'fixture/style.css': {
      url: 'https://example.test/style.css',
      loader: 'css',
    },
  },
};
monkey(option);
const globalDependency: GlobalDependency = {
  name: 'Library',
  url: npmCdn.jsdelivr(),
};
const resourceDependency: ResourceDependency = {
  loader: 'json',
  url: npmCdn.jsdelivr(),
};
// @ts-expect-error resources cannot be configured as globals
monkey({ entry: 'main.ts', externalGlobals: { data: resourceDependency } });
monkey({
  entry: 'main.ts',
  externalGlobals: {
    // @ts-expect-error global dependencies now require name
    data: { global: 'Library', url: npmCdn.jsdelivr() },
  },
  externalResources: {
    // @ts-expect-error resources do not accept global bindings
    data: { global: 'Library', url: npmCdn.jsdelivr() },
  },
});
// @ts-expect-error the mixed dependencies option was removed
monkey({ entry: 'main.ts', dependencies: { data: globalDependency } });
monkey({
  entry: 'main.ts',
  externalResources: {
    'data?url': { url: npmCdn.jsdelivr() },
    'data?raw': { url: npmCdn.jsdelivr() },
  },
});
monkey({
  entry: 'main.ts',
  externalGlobals: {
    // @ts-expect-error global dependencies use url, not the removed urls field
    data: { name: 'Library', urls: [], url: 'https://example.test/data' },
  },
});
monkey({
  entry: 'main.ts',
  externalResources: {
    // @ts-expect-error the redundant discriminator was removed
    data: { type: 'resource', loader: 'raw', url: 'https://example.test/data' },
  },
});
// @ts-expect-error an entry is required
monkey({});
monkey({
  entry: 'main.ts',
  // @ts-expect-error assetPublicPath must be a string
  assetPublicPath: true,
});

expectTypeOf<typeof GM.audio>().toEqualTypeOf<import('$').GmAsyncAudioType>();
expectTypeOf<typeof import('$').GM_getValue>().toEqualTypeOf<
  import('$').GmGetValueType
>();

// @ts-expect-error asset configuration is now flat
monkey({ entry: 'main.ts', assets: {} });
// @ts-expect-error output configuration is now flat
monkey({ entry: 'main.ts', output: { script: 'test.user.js' } });
// @ts-expect-error CSS configuration is now flat
monkey({ entry: 'main.ts', css: { inject: 'dom' } });
expectTypeOf<CssInject>().toEqualTypeOf<string | ((css: string) => void)>();
monkey({ entry: 'main.ts', cssInject: 'css => console.log(css)' });
// @ts-expect-error cssInject no longer accepts boolean modes
monkey({ entry: 'main.ts', cssInject: false });
monkey({
  entry: 'main.ts',
  scriptFile: 'test.user.js',
  metaFile: true,
  devNamePrefix: '',
  cssInject: (css) => {
    expectTypeOf(css).toEqualTypeOf<string>();
  },
  assetPublicPath: 'https://example.test/',
});
monkey({
  entry: 'main.ts',
  metaFile: (file) => {
    expectTypeOf(file).toEqualTypeOf<string>();
    return `meta/${file}`;
  },
});
// @ts-expect-error metaFile callbacks must return a string synchronously
monkey({ entry: 'main.ts', metaFile: async (file) => file });
// @ts-expect-error use Vite server.open
monkey({ entry: 'main.ts', dev: { install: { open: true } } });
// @ts-expect-error publicPath alone selects resource mode
monkey({ entry: 'main.ts', assets: { mode: 'inline' } });

expectTypeOf<GlobalDependency['url']>().toEqualTypeOf<
  DependencyUrl | DependencyUrl[]
>();
monkey({
  entry: 'main.ts',
  externalGlobals: {
    single: { name: 'Single', url: npmCdn.jsdelivr() },
    multiple: {
      name: 'Multiple',
      url: [
        'https://example.test/first.js',
        npmCdn.unpkg(),
        async () => 'https://example.test/last.js',
      ],
    },
    manual: { name: 'Manual', url: [] },
  },
});
monkey({
  entry: 'main.ts',
  externalResources: {
    // @ts-expect-error resource dependencies accept one URL only
    data: { loader: 'raw', url: ['https://example.test/data'] },
  },
});
