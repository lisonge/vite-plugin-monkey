import { createRequire } from 'node:module';
import path from 'node:path';
import { normalizePath, type Plugin, type Rolldown } from 'vite';
import type { PluginFactory } from '../vite/types.ts';
import type { NormalizedConfig } from '../config/resolved.ts';
import {
  coreJsEntry,
  nativeGlobalsBootstrapId,
  nativeGlobalsId,
  resolvedNativeGlobalsId,
} from './config.ts';
import { injectNativeGlobals, nativeGlobalsFilter } from './inject.ts';
import { nativeGlobalsModule } from './module.ts';

function eligible(code: string, id: string, filter: RegExp) {
  return (
    !id.startsWith(resolvedNativeGlobalsId) &&
    !/\/node_modules\/core-js(?:-pure)?\//.test(normalizePath(id)) &&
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
  let filter: RegExp;
  const resolveBundled = (id: string) => {
    if (id === nativeGlobalsBootstrapId)
      return { id, external: true, moduleSideEffects: false as const };
    if (id.startsWith(nativeGlobalsId + '?')) return '\0' + id;
  };
  const loadFacade = (id: string) => {
    if (!id.startsWith(resolvedNativeGlobalsId + '?')) return;
    const names = id.slice(resolvedNativeGlobalsId.length + 1).split(',');
    return `export { ${config.nativeGlobals.filter((name) => names.includes(name)).join(', ')} } from ${JSON.stringify(nativeGlobalsBootstrapId)};`;
  };
  return {
    name: 'plugin-monkey:native-globals',
    enforce: 'post',
    config: {
      order: 'post',
      async handler(userConfig, environment) {
        config = (await getContext(userConfig.root)).config;
        building = environment.command === 'build';
        if (!config.nativeGlobals.length) return;
        filter = nativeGlobalsFilter(config.nativeGlobals);
        entries =
          config.nativeGlobalsSource === 'core-js-pure'
            ? [
                ...new Set(
                  config.nativeGlobals.flatMap(
                    (name) => coreJsEntry(name) ?? [],
                  ),
                ),
              ]
            : [];
        if (entries.length) {
          const require = createRequire(
            path.resolve(userConfig.root ?? '', 'package.json'),
          );
          for (const entry of entries) {
            try {
              require.resolve(entry);
            } catch (cause) {
              throw new Error(
                `[plugin-monkey] Cannot resolve ${entry} from the project. Install core-js-pure with: pnpm add core-js-pure`,
                { cause },
              );
            }
          }
        }
        if (building) return;
        const optimize = (userConfig.optimizeDeps ??= {});
        if (entries.length)
          optimize.include = [
            ...new Set([...(optimize.include ?? []), ...entries]),
          ];
        // Inject before prebundling so core-js internals stay excluded even when
        // the optimizer places them in shared chunks with other dependencies.
        const optimizer: Rolldown.Plugin = {
          name: 'plugin-monkey:native-globals-deps',
          resolveId: resolveBundled,
          load: loadFacade,
          transform: {
            order: 'post',
            handler(code, id) {
              // Shared core-js helpers must initialize before the provider that
              // imports their exports, just like core-js's own modules.
              if (entries.length && id === '\0rolldown/runtime.js') return;
              if (!eligible(code, id, filter)) return;
              return injectNativeGlobals(
                code,
                this.parse(code),
                config.nativeGlobals,
                nativeGlobalsBootstrapId,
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
      if (building) return resolveBundled(id);
      if (id === nativeGlobalsId || id === nativeGlobalsBootstrapId)
        return resolvedNativeGlobalsId;
    },
    load(id) {
      if (building) return loadFacade(id);
      if (id === resolvedNativeGlobalsId)
        return nativeGlobalsModule(
          config.nativeGlobals,
          config.nativeGlobalsSource,
        );
    },
    transform(code, id, options) {
      if (
        options?.ssr ||
        !config.nativeGlobals.length ||
        ('depsOptimizer' in this.environment &&
          this.environment.depsOptimizer?.isOptimizedDepFile(id)) ||
        !eligible(code, id, filter)
      )
        return;
      return injectNativeGlobals(
        code,
        this.parse(code),
        config.nativeGlobals,
        building ? nativeGlobalsBootstrapId : nativeGlobalsId,
        /\.cjs(?:$|\?)/.test(id) || undefined,
      );
    },
  };
};
