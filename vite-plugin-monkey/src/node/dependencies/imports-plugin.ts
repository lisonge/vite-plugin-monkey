import type { PluginFactory } from '../vite/types.ts';
import MagicString from 'magic-string';
import { validateImportUrl } from '../config/validate.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import {
  createDependencyResolver,
  type DependencyResolver,
} from './resolve.ts';
import { isResourceImport, resourceImportId } from './import-resource-id.ts';

export const externalImportsFactory: PluginFactory = (getConfig) => {
  let resolveDependency: DependencyResolver | undefined;
  return {
    name: 'plugin-monkey:externalImports',
    apply: 'build',
    enforce: 'post',
    resolveId(id) {
      if (isResourceImport(id)) return { id, external: true };
    },
    buildStart() {
      const { entry, externalImports } = getConfig();
      resolveDependency = Object.keys(externalImports).length
        ? createDependencyResolver(this.environment, entry)
        : undefined;
    },
    async transform(code) {
      if (
        !resolveDependency ||
        (!code.includes('import') && !code.includes('export'))
      )
        return;
      const { externalImports } = getConfig();
      const imports = getProgramImportNodes(this.parse(code), true).filter(
        ({ value }) => Object.hasOwn(externalImports, value),
      );
      if (!imports.length) return;
      const result = new MagicString(code);
      for (const { node, value } of imports) {
        const dependency = externalImports[value];
        const { url } = await resolveDependency(value, dependency.url);
        if (typeof dependency.url === 'function') validateImportUrl(url);
        result.update(
          node.source.start,
          node.source.end,
          JSON.stringify(
            dependency.resource ? resourceImportId(value, url) : url,
          ),
        );
      }
      return {
        code: result.toString(),
        map: result.generateMap({ hires: true }),
      };
    },
  };
};
