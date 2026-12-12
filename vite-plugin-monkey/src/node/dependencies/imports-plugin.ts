import type { PluginFactory } from '../vite/types.ts';
import MagicString from 'magic-string';
import type { MonkeyContext } from '../config/context.ts';
import { validateImportUrl } from '../config/validate.ts';
import { getNpmCdnPath } from '../npm-cdn.ts';
import { getProgramImportNodes } from '../utils/imports.ts';
import { createPackageResolver, type PackageResolver } from '../utils/pkg.ts';
import { isResourceImport, resourceImportId } from './import-resource-id.ts';

export const externalImportsFactory: PluginFactory = (getContext) => {
  let context: MonkeyContext;
  let resolvePackage: PackageResolver;
  const urls = new Map<string, Promise<string>>();
  return {
    name: 'plugin-monkey:externalImports',
    apply: 'build',
    enforce: 'post',
    resolveId(id) {
      if (isResourceImport(id)) return { id, external: true };
    },
    async configResolved(config) {
      context = await getContext(config.root);
    },
    buildStart() {
      urls.clear();
      resolvePackage = createPackageResolver(
        this.environment,
        context.config.entry,
      );
    },
    async transform(code) {
      if (
        !Object.keys(context.config.externalImports).length ||
        (!code.includes('import') && !code.includes('export'))
      )
        return;
      const imports = getProgramImportNodes(this.parse(code), true).filter(
        ({ value }) => Object.hasOwn(context.config.externalImports, value),
      );
      if (!imports.length) return;
      const result = new MagicString(code);
      for (const { node, value } of imports) {
        let pending = urls.get(value);
        if (!pending) {
          const options = context.config.externalImports[value];
          const dependency =
            typeof options === 'object' ? options.url : options;
          pending = (async () => {
            let url: string;
            if (typeof dependency === 'string') url = dependency;
            else {
              url = await dependency(
                await resolvePackage(value, getNpmCdnPath(dependency)),
              );
              validateImportUrl(url);
            }
            return typeof options === 'object' && options.resource
              ? resourceImportId(value, url)
              : url;
          })();
          urls.set(value, pending);
        }
        result.update(
          node.source.start,
          node.source.end,
          JSON.stringify(await pending),
        );
      }
      return {
        code: result.toString(),
        map: result.generateMap({ hires: true }),
      };
    },
  };
};
