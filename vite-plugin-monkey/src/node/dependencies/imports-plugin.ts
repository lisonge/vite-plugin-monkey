import type { PluginFactory } from '../vite/types.ts';
import type { NormalizedConfig } from '../config/resolved.ts';
import type { ImportDependency } from '../config/types.ts';
import { loadResource } from './resources-plugin.ts';
import {
  parseResourceId,
  resourceId,
  resolveResourceId,
} from './resource-modules.ts';
import { createNameAllocator } from '../ast/names.ts';
import { createInjector, type Injector } from '../modules/injector.ts';
import { getUpperCaseName } from '../utils/code.ts';
import MagicString from 'magic-string';
import { validateImportUrl } from '../config/validate.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import {
  getDependencyResolver,
  resetDependencies,
  type DependencyResolver,
} from './resolve.ts';
import {
  autoImportPrefix,
  isResourceImport,
  resourceImportId,
} from './import-resource-id.ts';

export const externalImportsFactory: PluginFactory = (getConfig) => {
  const mappings = new Map<string, ImportDependency>();
  let resources: NormalizedConfig['externalResources'] | undefined;
  let resolveDependency: DependencyResolver | undefined;
  return {
    name: 'plugin-monkey:externalImports',
    apply: 'build',
    enforce: 'post',
    resolveId(id) {
      if (isResourceImport(id)) return { id, external: true };
      if (resources) return resolveResourceId(id);
    },
    load(id) {
      if (!resources || !resolveDependency) return;
      const resource = parseResourceId(id);
      if (resource)
        return loadResource(
          resource,
          resources,
          resolveDependency,
          this.environment.config.assetsInclude,
        );
    },
    buildStart() {
      resetDependencies(this.environment);
      const { entry, externalGlobals, externalImports } = getConfig();
      resources = this.environment.config.isWorker
        ? undefined
        : getConfig().externalResources;
      mappings.clear();
      for (const [name, dependency] of Object.entries(externalImports)) {
        if (
          !this.environment.config.isWorker &&
          Object.hasOwn(externalGlobals, name)
        )
          continue;
        mappings.set(name, dependency);
      }
      resolveDependency =
        mappings.size || (resources && Object.keys(resources).length)
          ? getDependencyResolver(this.environment, entry)
          : undefined;
    },
    async transform(code) {
      if (
        !resolveDependency ||
        (!code.includes('import') && !code.includes('export'))
      )
        return;
      const ast = this.parse(code);
      const imports = getProgramImportNodes(ast, true).filter(
        ({ value }) =>
          mappings.has(value) || (resources && Object.hasOwn(resources, value)),
      );
      if (!imports.length) return;
      const result = new MagicString(code);
      let injector: Injector | undefined;
      for (const { node, value } of imports) {
        const dependency = mappings.get(value);
        if (!dependency && node.type === 'ImportExpression') {
          injector ??= createInjector(createNameAllocator(ast));
          const load = injector.use(
            resourceId(value, true),
            'load',
            getUpperCaseName(value) ?? 'load',
          );
          result.update(node.start, node.end, `${load}()`);
          continue;
        }
        let id: string;
        if (!dependency) id = resourceId(value);
        // Inspect only retained imports after tree shaking.
        else if (dependency.resource === 'auto')
          id = autoImportPrefix + encodeURIComponent(value);
        else {
          const { url } = await resolveDependency(value, dependency.url);
          if (typeof dependency.url !== 'string') validateImportUrl(url);
          id = dependency.resource ? resourceImportId(value, url) : url;
        }
        result.update(node.source.start, node.source.end, JSON.stringify(id));
      }
      if (injector) result.prepend(injector.imports());
      return {
        code: result.toString(),
        map: result.generateMap({ hires: true }),
      };
    },
  };
};
