import { normalizePath, type Plugin, type Rolldown } from 'vite';
import type { PluginFactory } from '../vite/types.ts';
import type { SharedConfig } from '../config/resolved.ts';
import { nativeGlobalsId, resolvedNativeGlobalsId } from './config.ts';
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

const providerId = resolvedNativeGlobalsId + '/nativeGlobals.js';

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

export const nativeGlobalsFactory: PluginFactory<SharedConfig> = (
  getConfig,
): Plugin => {
  let entries: string[] = [];
  let sources: GlobalSource[];
  let filter: RegExp;
  const resolveOptimized = (id: string) => {
    if (id === nativeGlobalsId)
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
    apply: (_, env) => !env.isPreview,
    enforce: 'post',
    config: {
      order: 'post',
      handler(userConfig, environment) {
        const { nativeGlobals, autoImportGmApi } = getConfig();
        sources = [];
        if (nativeGlobals.names.length)
          sources.push({
            from: nativeGlobalsId,
            imports: nativeGlobals.names,
          });
        if (autoImportGmApi) sources.push({ from: '$', imports: gmApiNames });
        entries =
          nativeGlobals.source === 'polyfill'
            ? resolvePolyfillEntries(nativeGlobals.names, userConfig.root)
            : [];
        if (!sources.length) return;
        filter = globalsFilter(sources.flatMap((source) => source.imports));
        if (environment.command === 'build') return;
        const optimize = (userConfig.optimizeDeps ??= {});
        if (entries.length)
          optimize.include = [
            ...new Set([...(optimize.include ?? []), ...entries]),
          ];
        // Inject before prebundling so polyfill internals stay excluded even when
        // the optimizer places them in shared chunks with other dependencies.
        const optimizer: Rolldown.Plugin = {
          name: 'plugin-monkey:native-globals-deps',
          resolveId: resolveOptimized,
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
      if (id === nativeGlobalsId)
        return { id: providerId, moduleSideEffects: false };
      if (id.startsWith(nativeGlobalsId + '?')) return '\0' + id;
    },
    load(id) {
      if (id === providerId) {
        const { names, source } = getConfig().nativeGlobals;
        return nativeGlobalsModule(names, source);
      }
      return loadFacade(id);
    },
    transform(code, id, options) {
      if (
        options?.ssr ||
        (entries.length && id === '\0rolldown/runtime.js') ||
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
