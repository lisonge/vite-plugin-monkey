import { extname } from 'node:path';
import type { ResolvedConfig } from 'vite';
import type { BuildResource } from '../assets/resources.ts';
import type { ResourceLoader } from '../config/types.ts';
import type { PluginFactory } from '../vite/types.ts';
import MagicString from 'magic-string';
import { lookup } from 'mrmime';
import { getProgramImportNodes } from '../ast/imports.ts';
import { getSafeIdentifier, getUpperCaseName } from '../utils/code.ts';
import { requestQuery } from '../vite/shared/requests.ts';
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

function inferResourceFileLoader(
  name: string,
  file: string,
  assetsInclude: ResolvedConfig['assetsInclude'],
): ResourceLoader {
  switch (extname(file).toLowerCase()) {
    case '.css':
      return requestQuery(name).has('inline') ? 'raw' : 'css';
    case '.json':
      return 'json';
  }
  if (assetsInclude(file)) return 'url';
  throw new Error(
    `[plugin-monkey] Missing resource loader ${name}; specify loader or use ?url or ?raw`,
  );
}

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
      if (id === resolvedLoaderId) return loaderModuleCode;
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
      const urlPath = URL.canParse(resourceUrl)
        ? new URL(resourceUrl).pathname
        : resourceUrl.split(/[?#]/)[0];
      const resolvedFile = (pkg?.resolveName ?? importName).split(/[?#]/)[0];
      const loader =
        resOption.loader ??
        inferResourceFileLoader(
          importName,
          extname(urlPath) ? urlPath : resolvedFile,
          this.environment.config.assetsInclude,
        );
      const mimeType =
        loader === 'url'
          ? (lookup(urlPath) ??
            lookup(resolvedFile) ??
            'application/octet-stream')
          : undefined;
      // Vite retains module metadata for unchanged modules across watch rebuilds.
      return {
        code: resourceModuleCode(loader, dynamic, resourceName, mimeType),
        meta: {
          monkeyResource: {
            loader,
            name: resourceName,
            url: resourceUrl,
            grant:
              loader === 'url' ? 'GM_getResourceURL' : 'GM_getResourceText',
          } satisfies BuildResource,
        },
      };
    },
  };
};
