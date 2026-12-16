import type { PluginFactory } from '../types.ts';
import MagicString from 'magic-string';
import { existFile } from '../../utils/files.ts';
import { styleExts, requestQuery } from '../shared/requests.ts';
import type { Rolldown } from 'vite';
import { getProgramImportNodes } from '../../ast/imports.ts';
import { getUpperCaseName } from '../../utils/code.ts';
import { createInjector } from '../../modules/injector.ts';
import { createNameAllocator } from '../../ast/names.ts';
import { cssModuleId, cssResourceModuleId } from '../../runtime/css.ts';

const moduleExts = styleExts.map((ext) => '.module' + ext);
const excluded = (id: string) =>
  /[\0?&]/.test(id) || moduleExts.some((ext) => id.endsWith(ext));

const staticCssIdSuffix = '.__monkey-css';
export const cssFactory: PluginFactory = (getConfig) => {
  // Watch rebuilds can reuse transformed modules containing earlier IDs.
  const ids = new Map<string, number>();
  function cssId(resolved: string) {
    let id = ids.get(resolved);
    if (id === undefined) {
      id = ids.size;
      ids.set(resolved, id);
    }
    return id;
  }
  const resolveCssImport = async (
    pluginContext: Rolldown.TransformPluginContext,
    importer: string,
    value: string,
  ): Promise<string | undefined> => {
    // Resolving uno.css here would trigger a second UnoCSS scan.
    if (value.startsWith('virtual:') || value === 'uno.css' || excluded(value))
      return;
    if (Object.hasOwn(getConfig().externalResources, value)) return;
    const resolvedId = (await pluginContext.resolve(value, importer))?.id;
    if (
      !resolvedId ||
      excluded(resolvedId) ||
      !styleExts.some((ext) => resolvedId.endsWith(ext))
    )
      return;
    if (await existFile(resolvedId)) return resolvedId;
  };
  return {
    name: 'plugin-monkey:css',
    apply: 'build',
    enforce: 'post',
    resolveId(source) {
      // Share the injector with CSS assets collected after Vite builds the chunks.
      if (source === cssModuleId || source === cssResourceModuleId)
        return { id: source, external: true, moduleSideEffects: false };
      if (source.endsWith(staticCssIdSuffix)) return source;
    },
    load(id) {
      // handle static css
      if (!id.endsWith(staticCssIdSuffix)) return;
      const staticId = id.slice(0, -staticCssIdSuffix.length);
      return `import css from ${JSON.stringify(staticId + '?inline')};
import { _css } from '${cssModuleId}';
_css(css, ${cssId(staticId)});
export default undefined;
`;
    },
    async transform(code, id) {
      if (requestQuery(id).has('inline')) return;
      if (!code.includes('import')) return;
      if (!styleExts.some((e) => code.includes(e))) return;
      const ast = this.parse(code);
      const importedCssNodes = (
        await Promise.all(
          getProgramImportNodes(ast)
            .filter(
              ({ node }) =>
                node.type !== 'ImportDeclaration' || !node.specifiers.length,
            )
            .map(async (item) => {
              const resolvedId = await resolveCssImport(this, id, item.value);
              return resolvedId ? { ...item, resolvedId } : undefined;
            }),
        )
      ).filter((item) => item !== undefined);
      if (!importedCssNodes.length) return;
      const ms = new MagicString(code);
      const injector = createInjector(createNameAllocator(ast));
      for (const n of importedCssNodes) {
        if (n.node.type === 'ImportExpression') {
          const loadName = injector.use(cssModuleId, '_css');
          const cssName = injector.use(
            n.resolvedId + '?inline',
            'default',
            getUpperCaseName(n.value) || 'css',
          );
          ms.update(
            n.node.start,
            n.node.end,
            `${loadName}(${cssName}, ${cssId(n.resolvedId)})`,
          );
        } else {
          const staticCssId = n.resolvedId + staticCssIdSuffix;
          ms.update(
            n.node.start,
            n.node.end,
            `import ${JSON.stringify(staticCssId)};`,
          );
        }
      }
      ms.prepend(injector.imports());
      return {
        code: ms.toString(),
        map: ms.generateMap(),
      };
    },
  };
};
