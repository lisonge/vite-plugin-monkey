import { lookup } from 'mrmime';
import { extname } from 'node:path';
import type { ResolvedConfig } from 'vite';
import type { BuildResource } from '../assets/resources.ts';
import type { ResourceLoader } from '../config/types.ts';
import type { NormalizedConfig } from '../config/resolved.ts';
import { requestQuery } from '../vite/shared/requests.ts';
import type { DependencyResolver } from './resolve.ts';
import { resourceModuleCode, type ResourceId } from './resource-modules.ts';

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

export async function loadResource(
  resource: ResourceId,
  resources: NormalizedConfig['externalResources'],
  resolveDependency: DependencyResolver,
  assetsInclude: ResolvedConfig['assetsInclude'],
) {
  const { importName } = resource;
  const resOption = resources[importName];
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
      assetsInclude,
    );
  const mimeType =
    loader === 'url'
      ? (lookup(urlPath) ?? lookup(resolvedFile) ?? 'application/octet-stream')
      : undefined;
  // Vite retains module metadata for unchanged modules across watch rebuilds.
  return {
    code: resourceModuleCode(resource, loader, resourceName, mimeType),
    meta: {
      monkeyResource: {
        loader,
        name: resourceName,
        customName: resOption.name !== undefined,
        url: resourceUrl,
        grant: loader === 'url' ? 'GM_getResourceURL' : 'GM_getResourceText',
      } satisfies BuildResource,
    },
  };
}
