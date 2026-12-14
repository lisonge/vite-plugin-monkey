import type { PluginFactory } from '../vite/types.ts';
import MagicString from 'magic-string';
import { lookup } from 'mrmime';
import { getProgramImportNodes } from '../utils/imports.ts';
import { getSafeIdentifier, getUpperCaseName } from '../utils/code.ts';
import { createPackageResolver, type PackageResolver } from '../utils/pkg.ts';
import { getNpmCdnPath } from '../npm-cdn.ts';
import type { MonkeyContext } from '../config/context.ts';
import { registerResource } from '../assets/resources.ts';

import {
  loaderModuleCode,
  loaderModId,
  virtualloaderModId,
  getExportModuleCode,
  isRawResId,
  getValueResId,
  getVirtualResId,
  getResNameTuple,
} from './resource-modules.ts';

export const externalResourceFactory: PluginFactory = (getContext) => {
  let context: MonkeyContext;
  let resolvePackage: PackageResolver;
  // Keep resolved entries across watch builds; emit only dependencies in the current graph.
  const resourceCache: Record<
    string,
    { resourceName: string; resourceUrl: string }
  > = {};
  let resKeys: string[];
  return {
    name: 'plugin-monkey:externalResource',
    enforce: 'post',
    apply: 'build',
    config: {
      order: 'post',
      async handler(config) {
        context = await getContext(config.root);
        resKeys = Object.keys(context.config.externalResources);
      },
    },
    buildStart() {
      resolvePackage = createPackageResolver(
        this.environment,
        context.config.entry,
      );
    },
    resolveId(id) {
      if (id === loaderModId) return virtualloaderModId;
      if (isRawResId(id)) return getVirtualResId(id);
    },
    async transform(code) {
      if (!code.includes('import')) return;
      if (!resKeys.some((k) => code.includes(k))) return;
      const nodes = getProgramImportNodes(this.parse(code)).filter((n) =>
        resKeys.includes(n.value),
      );
      if (!nodes.length) return;
      const ms = new MagicString(code);
      const importCodes: string[] = [];
      for (const { node, value } of nodes) {
        if (node.type === 'ImportDeclaration') {
          ms.update(
            node.source.start,
            node.source.end,
            JSON.stringify(getValueResId(value)),
          );
        } else {
          const loadName = getSafeIdentifier(
            getUpperCaseName(value) || 'r',
            code,
            importCodes,
          );
          importCodes.push(
            `import { _ as ${loadName}} from ${JSON.stringify(getValueResId(value, true))};`,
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
      if (id === virtualloaderModId)
        return loaderModuleCode(context.config.cssInject);
      const [importName, dynamic] = getResNameTuple(id) || [];
      if (dynamic === undefined) return;
      if (!importName) return;
      const resOption = context.config.externalResources[importName];
      if (!resOption) return;
      const resourceName = resOption.name ?? 'resource:' + importName;
      const resolvedPackage =
        typeof resOption.url === 'function'
          ? await resolvePackage(importName, getNpmCdnPath(resOption.url))
          : undefined;
      const resourceUrl =
        typeof resOption.url === 'string'
          ? resOption.url
          : await resOption.url(resolvedPackage!);
      resourceCache[importName] = {
        resourceName,
        resourceUrl,
      };
      const mimeType =
        lookup(resourceUrl.split(/[?#]/)[0]) ??
        lookup(resolvedPackage?.resolveName ?? importName.split('?')[0]) ??
        'application/octet-stream';
      return getExportModuleCode(resOption.loader + 'Loader', dynamic, [
        resourceName,
        mimeType,
      ]);
    },
    generateBundle(_, bundle) {
      const usedModIdSet = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds) {
          const name = getResNameTuple(id)?.[0];
          if (name) usedModIdSet.add(name);
        }
      }
      const collectResource: Record<string, string> = Object.create(null);
      Object.entries(resourceCache).forEach(
        ([importName, { resourceName, resourceUrl }]) => {
          if (usedModIdSet.has(importName)) {
            const { loader } = context.config.externalResources[importName];
            context.state.requiredGrants.add(
              loader === 'url' ? 'GM_getResourceURL' : 'GM_getResourceText',
            );
            registerResource(
              collectResource,
              context.config.userscript.resource,
              resourceName,
              resourceUrl,
            );
          }
        },
      );
      context.state.collectResource = collectResource;
    },
  };
};
