import type { PluginFactory } from '../types.ts';
import MagicString from 'magic-string';
import { existFile } from '../../utils/files.ts';
import { styleExts, requestQuery } from '../shared/requests.ts';
import type { Rolldown } from 'vite';
import { getProgramImportNodes } from '../../ast/imports.ts';
import { getSafeIdentifier, getUpperCaseName } from '../../utils/code.ts';

import { cssModuleId, getCssModuleCode } from '../../runtime/css.ts';

const moduleExts = styleExts.map((ext) => '.module' + ext);
const excluded = (id: string) =>
  /[\0?&]/.test(id) || moduleExts.some((ext) => id.endsWith(ext));

const staticCssIdSuffix = '.__monkey-css';
export const cssFactory: PluginFactory = (getConfig) => {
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
      if (source === cssModuleId) return source;
      if (source.endsWith(staticCssIdSuffix)) return source;
    },
    load(id) {
      if (id === cssModuleId) return getCssModuleCode(getConfig().cssInject);
      // handle static css
      if (!id.endsWith(staticCssIdSuffix)) return;
      const staticId = id.slice(0, -staticCssIdSuffix.length);
      // https://github.com/lisonge/vite-plugin-monkey/issues/249
      const name = getUpperCaseName(staticId.split('/').at(-1)) || 'css';
      return `import ${name} from ${JSON.stringify(staticId + '?inline')};
import { _css } from '${cssModuleId}';
${name} && _css(${name});
export default undefined;
`;
    },
    async transform(code, id) {
      if (requestQuery(id).has('inline')) return;
      if (!code.includes('import')) return;
      if (!styleExts.some((e) => code.includes(e))) return;
      const importedCssNodes = (
        await Promise.all(
          getProgramImportNodes(this.parse(code))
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
      const loadName = getSafeIdentifier('_css', code);
      const importList: string[] = [
        `import {_css as ${loadName}} from '${cssModuleId}';`,
      ];
      const nameCache: Record<string, string> = {};
      for (const n of importedCssNodes) {
        if (n.node.type === 'ImportExpression') {
          const inlineCssId = n.value + '?inline';
          if (!nameCache[inlineCssId]) {
            const cssName = getSafeIdentifier(
              getUpperCaseName(n.value) || 'css',
              code,
              importList,
            );
            nameCache[inlineCssId] = cssName;
            importList.push(
              `import ${cssName} from ${JSON.stringify(inlineCssId)};`,
            );
          }
          ms.update(
            n.node.start,
            n.node.end,
            `${loadName}(${nameCache[inlineCssId]})`,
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
      ms.prepend(importList.join('\n'));
      return {
        code: ms.toString(),
        map: ms.generateMap(),
      };
    },
  };
};
