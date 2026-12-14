import { normalizePath, type Plugin, type Rolldown } from 'vite';
import type { PluginFactory } from '../vite/types.ts';
import type { NormalizedConfig } from '../config/resolved.ts';
import {
  nativeGlobalsBootstrapId,
  nativeGlobalsId,
  resolvedNativeGlobalsId,
} from './config.ts';
import {
  globalStatements,
  globalsFilter,
  injectGlobals,
  type GlobalSource,
} from './inject.ts';
import { gmApiNames } from '../permissions/names.ts';
import { clientId } from '../vite/build/redirectClient.ts';
import { nativeGlobalsModule } from './module.ts';
import { polyfillModulePattern, resolvePolyfillEntries } from './polyfill.ts';

function eligible(code: string, id: string, filter: RegExp) {
  return (
    id !== clientId &&
    !id.startsWith(resolvedNativeGlobalsId) &&
    !polyfillModulePattern.test(normalizePath(id)) &&
    (id.startsWith('\0') || /\.(?:[cm]?[jt]sx?|vue|svelte)(?:$|\?)/.test(id)) &&
    !/[?&]type=style(?:&|$)/.test(id) &&
    // Escaped identifier spellings are resolved by the parser as well.
    (code.includes('\\u') || filter.test(code))
  );
}

function checkExcluded(entries: string[], excluded: string[] = []) {
  for (const entry of entries) {
    const conflict = excluded.find(
      (name) => entry === name || entry.startsWith(name + '/'),
    );
    if (conflict)
      throw new Error(
        `[plugin-monkey] nativeGlobals requires ${entry}, but optimizeDeps.exclude contains ${conflict}`,
      );
  }
}

export const nativeGlobalsFactory: PluginFactory = (getContext): Plugin => {
  let config: NormalizedConfig;
  let entries: string[] = [];
  let building = false;
  let sources: GlobalSource[];
  let filter: RegExp;
  const resolveBundled = (id: string) => {
    if (id === nativeGlobalsBootstrapId)
      return { id, external: true, moduleSideEffects: false as const };
    if (id.startsWith(nativeGlobalsId + '?')) return '\0' + id;
  };
  const loadFacade = (id: string) => {
    if (!id.startsWith(resolvedNativeGlobalsId + '?')) return;
    const names = id.slice(resolvedNativeGlobalsId.length + 1).split(',');
    return globalStatements(sources, new Set(names), 'export');
  };
  return {
    name: 'plugin-monkey:native-globals',
    enforce: 'post',
    config: {
      order: 'post',
      async handler(userConfig, environment) {
        config = (await getContext(userConfig.root)).config;
        building = environment.command === 'build';
        sources = [];
        if (config.nativeGlobals.length)
          sources.push({
            from: nativeGlobalsBootstrapId,
            imports: config.nativeGlobals,
          });
        if (config.autoImportGmApi)
          sources.push({ from: '$', imports: gmApiNames });
        if (!sources.length) return;
        filter = globalsFilter(sources.flatMap((source) => source.imports));
        entries =
          config.nativeGlobalsSource === 'polyfill'
            ? resolvePolyfillEntries(config.nativeGlobals, userConfig.root)
            : [];
        if (building) return;
        const optimize = (userConfig.optimizeDeps ??= {});
        if (entries.length)
          optimize.include = [
            ...new Set([...(optimize.include ?? []), ...entries]),
          ];
        // Inject before prebundling so polyfill internals stay excluded even when
        // the optimizer places them in shared chunks with other dependencies.
        const optimizer: Rolldown.Plugin = {
          name: 'plugin-monkey:native-globals-deps',
          resolveId: resolveBundled,
          load: loadFacade,
          transform: {
            order: 'post',
            handler(code, id) {
              // Shared helpers must initialize before the polyfills that import them.
              if (entries.length && id === '\0rolldown/runtime.js') return;
              if (!eligible(code, id, filter)) return;
              return injectGlobals(
                code,
                this.parse(code),
                sources,
                id !== '\0rolldown/runtime.js',
              );
            },
          },
        };
        const options = (optimize.rolldownOptions ??= {});
        options.plugins = [options.plugins, optimizer];
      },
    },
    configResolved(resolved) {
      if (resolved.command === 'serve')
        checkExcluded(entries, resolved.optimizeDeps.exclude);
    },
    resolveId(id) {
      if (
        !building &&
        (id === nativeGlobalsId || id === nativeGlobalsBootstrapId)
      )
        return resolvedNativeGlobalsId;
      return resolveBundled(id);
    },
    load(id) {
      if (!building && id === resolvedNativeGlobalsId)
        return nativeGlobalsModule(
          config.nativeGlobals,
          config.nativeGlobalsSource,
        );
      return loadFacade(id);
    },
    transform(code, id, options) {
      if (
        options?.ssr ||
        !sources.length ||
        ('depsOptimizer' in this.environment &&
          this.environment.depsOptimizer?.isOptimizedDepFile(id)) ||
        !eligible(code, id, filter)
      )
        return;
      return injectGlobals(
        code,
        this.parse(code),
        sources,
        /\.cjs(?:$|\?)/.test(id) || undefined,
      );
    },
  };
};
