import type { BuildResource } from '../assets/resources.ts';
import type { PluginFactory } from '../vite/types.ts';
import MagicString from 'magic-string';
import { lookup } from 'mrmime';
import { getProgramImportNodes } from '../ast/imports.ts';
import { getSafeIdentifier, getUpperCaseName } from '../utils/code.ts';
import {
  createDependencyResolver,
  type DependencyResolver,
} from './resolve.ts';

import {
  loaderModuleCode,
  resolvedLoaderId,
  resourceModuleCode,
  resourceId,
  resolveResourceId,
  parseResourceId,
} from './resource-modules.ts';

export const externalResourceFactory: PluginFactory = (getConfig) => {
  let resolveDependency: DependencyResolver;
  let resKeys: string[];
  return {
    name: 'plugin-monkey:externalResource',
    enforce: 'post',
    apply: 'build',
    buildStart() {
      const { entry, externalResources } = getConfig();
      resKeys = Object.keys(externalResources);
      resolveDependency = createDependencyResolver(this.environment, entry);
    },
    resolveId: resolveResourceId,
    transform(code) {
      if (!code.includes('import') && !code.includes('export')) return;
      if (!resKeys.some((k) => code.includes(k))) return;
      const nodes = getProgramImportNodes(this.parse(code), true).filter((n) =>
        Object.hasOwn(getConfig().externalResources, n.value),
      );
      if (!nodes.length) return;
      const ms = new MagicString(code);
      const importCodes: string[] = [];
      for (const { node, value } of nodes) {
        if (node.type !== 'ImportExpression') {
          ms.update(
            node.source.start,
            node.source.end,
            JSON.stringify(resourceId(value)),
          );
        } else {
          const loadName = getSafeIdentifier(
            getUpperCaseName(value) || 'r',
            code,
            importCodes,
          );
          importCodes.push(
            `import { _ as ${loadName}} from ${JSON.stringify(resourceId(value, true))};`,
          );
          ms.update(node.start, node.end, `${loadName}()`);
        }
      }
      ms.prepend(importCodes.join('\n'));
      return {
        code: ms.toString(),
        map: ms.generateMap(),
      };
    },
    async load(id) {
      if (id === resolvedLoaderId)
        return loaderModuleCode(getConfig().cssInject);
      const resource = parseResourceId(id);
      if (!resource) return;
      const { importName, dynamic } = resource;
      const resOption = getConfig().externalResources[importName];
      if (!resOption) return;
      const { url: resourceUrl, pkg } = await resolveDependency(
        importName,
        resOption.url,
      );
      const resourceName = resOption.name ?? 'resource:' + importName;
      const mimeType =
        lookup(resourceUrl.split(/[?#]/)[0]) ??
        lookup(pkg?.resolveName ?? importName.split('?')[0]) ??
        'application/octet-stream';
      // Vite retains module metadata for unchanged modules across watch rebuilds.
      return {
        code: resourceModuleCode(
          resOption.loader,
          dynamic,
          resourceName,
          mimeType,
        ),
        meta: {
          monkeyResource: {
            name: resourceName,
            url: resourceUrl,
            grant:
              resOption.loader === 'url'
                ? 'GM_getResourceURL'
                : 'GM_getResourceText',
          } satisfies BuildResource,
        },
      };
    },
  };
};
