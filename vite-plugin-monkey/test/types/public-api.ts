import '../../style.d.ts';
import { expectTypeOf } from 'vitest';
import createStyle from './fixture.css?style';
expectTypeOf(createStyle).toEqualTypeOf<() => HTMLStyleElement>();
monkey({ entry: 'main.ts', userscript: { grant: ['GM_getValue'] } });
monkey({ entry: 'main.ts', userscript: { grant: 'none' } });
// @ts-expect-error grant accepts an array or none, not a single API name
monkey({ entry: 'main.ts', userscript: { grant: 'GM_getValue' } });
// @ts-expect-error permissions was removed
monkey({ entry: 'main.ts', permissions: { mode: 'detect' } });
// @ts-expect-error development has no separate grant override
monkey({ entry: 'main.ts', dev: { grant: [] } });
// @ts-expect-error dynamic metadata belongs in the outer Vite configuration
monkey({ entry: 'main.ts', userscript: () => ({ name: 'Dynamic' }) });
import monkey from '../../src/node/index.ts';
import type { MonkeyOptions } from '../../src/node/index.ts';
import type { GM } from '$';
import type { Plugin } from 'vite';
import type { InlinePreset } from 'unimport';
import {
  npmCdn,
  scriptDataUrl,
  gmAutoImportPreset,
} from '../../src/node/index.ts';
import type {
  GlobalDependency,
  ResourceDependency,
  ResourceLoader,
  NpmCdnOptions,
  GmAutoImportPreset,
} from '../../src/node/index.ts';
expectTypeOf(
  npmCdn.jsdelivr({ global: 'Vue' }),
).toEqualTypeOf<GlobalDependency>();
expectTypeOf(
  npmCdn.jsdelivr({ loader: 'css' }),
).toEqualTypeOf<ResourceDependency>();
// @ts-expect-error select a CDN method; the namespace itself is not callable
npmCdn({ global: 'Vue' });
for (const cdn of [
  npmCdn.jsdelivr,
  npmCdn.unpkg,
  npmCdn.jsdelivrFastly,
  npmCdn.cdnjs,
  npmCdn.npmmirror,
]) {
  expectTypeOf(cdn({ global: 'Library' })).toEqualTypeOf<GlobalDependency>();
  expectTypeOf(cdn({ loader: 'raw' })).toEqualTypeOf<ResourceDependency>();
  const resolve = (options: NpmCdnOptions) => cdn(options);
  expectTypeOf(resolve).returns.toEqualTypeOf<
    GlobalDependency | ResourceDependency
  >();
  // @ts-expect-error global and loader remain mutually exclusive on CDN methods
  cdn({ global: 'Library', loader: 'raw' });
  // @ts-expect-error select the CDN through the method, not an option
  cdn({ global: 'Library', provider: 'unpkg' });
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
expectTypeOf(resolveCdn).returns.toEqualTypeOf<
  GlobalDependency | ResourceDependency
>();
expectTypeOf<
  NonNullable<MonkeyOptions['externalGlobals']>[string]
>().toEqualTypeOf<GlobalDependency>();
expectTypeOf<
  NonNullable<MonkeyOptions['externalResources']>[string]
>().toEqualTypeOf<ResourceDependency>();
// @ts-expect-error the mixed dependency type was removed
import type { Dependency } from '../../src/node/index.ts';
expectTypeOf<Dependency>();
// @ts-expect-error a loading method is required
npmCdn.jsdelivr();
// @ts-expect-error path does not select a loading method
npmCdn.unpkg({ path: 'dist/index.js' });
// @ts-expect-error the provider option was removed
npmCdn.jsdelivr({ global: 'Vue', provider: 'unpkg' });
// @ts-expect-error global and loader are mutually exclusive
npmCdn.jsdelivr({ global: 'Vue', loader: 'css' });
const conflictingCdn = { global: 'Vue', loader: 'css' as const };
// @ts-expect-error exclusivity also applies to variables
npmCdn.jsdelivr(conflictingCdn);
// @ts-expect-error unsupported resource loader
npmCdn.jsdelivr({ loader: 'javascript' });
// @ts-expect-error the helper returns a dependency, not a URL resolver
npmCdn.jsdelivr({ global: 'Vue' })({ name: 'vue' });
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
  output: {},
  assets: {
    publicPath: 'https://example.test/releases/',
  },
  externalGlobals: {
    vue: {
      global: 'Vue',
      urls: ['https://example.test/vue.js'],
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
const globalDependency = npmCdn.jsdelivr({ global: 'Library' });
const resourceDependency = npmCdn.jsdelivr({ loader: 'json' });
// @ts-expect-error resources cannot be configured as globals
monkey({ entry: 'main.ts', externalGlobals: { data: resourceDependency } });
// @ts-expect-error globals cannot be configured as resources
monkey({ entry: 'main.ts', externalResources: { data: globalDependency } });
// @ts-expect-error the mixed dependencies option was removed
monkey({ entry: 'main.ts', dependencies: { data: globalDependency } });
monkey({
  entry: 'main.ts',
  // @ts-expect-error a resource dependency requires a loader
  externalResources: { data: { url: 'https://example.test/data.json' } },
});
monkey({
  entry: 'main.ts',
  externalGlobals: {
    // @ts-expect-error global dependencies use urls, not url
    data: { global: 'Library', urls: [], url: 'https://example.test/data' },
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
  output: {},
  assets: {
    // @ts-expect-error publicPath must be a string
    publicPath: true,
  },
});

expectTypeOf<typeof GM.audio>().toEqualTypeOf<import('$').GmAsyncAudioType>();
expectTypeOf<typeof import('$').GM_getValue>().toEqualTypeOf<
  import('$').GmGetValueType
>();

monkey({ entry: 'main.ts', assets: {} });
// @ts-expect-error use Vite server.open
monkey({ entry: 'main.ts', dev: { install: { open: true } } });
// @ts-expect-error publicPath alone selects resource mode
monkey({ entry: 'main.ts', assets: { mode: 'inline' } });
