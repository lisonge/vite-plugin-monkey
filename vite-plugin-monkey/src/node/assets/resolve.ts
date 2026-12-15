import { staticString } from '../ast/imports.ts';
import { lookup } from 'mrmime';
import type { ESTree, Rolldown } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import { createAssetMarker, rewriteAssetMarkers } from './markers.ts';
import { registerBuildResource } from './resources.ts';
import { createInjector, type Injector } from '../modules/injector.ts';
import { collectNames } from '../modules/names.ts';

const marker = createAssetMarker('asset');
export const assetMarker = marker.encode;
export const assetModuleId = 'virtual:monkey-assets';
export const assetRuntimeExpression = `(name, mime) =>
  GM_getResourceURL(name).replace(/^data:application;base64,/, 'data:' + mime + ';base64,')`;

export function registerAssetResource(
  name: string,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
): string {
  if (/\s/.test(name))
    throw new Error(
      `External asset names must not contain whitespace: ${name}`,
    );
  if (bundle[name]?.type !== 'asset')
    throw new Error(`Missing external asset: ${name}`);
  const url = new URL(
    name.split('/').map(encodeURIComponent).join('/'),
    context.config.assetPublicPath,
  ).href;
  const resourceName = 'asset:' + name;
  registerBuildResource(context, {
    name: resourceName,
    url,
    grant: 'GM_getResourceURL',
  });
  return resourceName;
}

function resourceExpression(
  name: string,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  injector: Injector,
) {
  const mime = lookup(name) ?? 'application/octet-stream';
  if (!context.config.assetPublicPath) {
    const asset = bundle[name];
    if (asset?.type !== 'asset')
      throw new Error(`Missing inline asset: ${name}`);
    return JSON.stringify(
      `data:${mime};base64,${Buffer.from(asset.source).toString('base64')}`,
    );
  }
  const resourceName = registerAssetResource(name, context, bundle);
  const getUrl = injector.use(assetModuleId, 'getAssetUrl');
  return `${getUrl}(${JSON.stringify(resourceName)}, ${JSON.stringify(mime)})`;
}

// Vite also renders URLs into CSS strings. Preserve the surrounding text and suffixes.
export const assetStringExpression = (
  value: string,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  injector: Injector,
): string =>
  marker.expression(value, (name) =>
    resourceExpression(name, context, bundle, injector),
  );

export const replaceAssetMarkers = (
  ast: ESTree.Program,
  code: string,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
) => {
  let injector: Injector | undefined;
  const resolve = (name: string) => {
    injector ??= createInjector(collectNames(code, ast).identifiers);
    return resourceExpression(name, context, bundle, injector);
  };
  const result = rewriteAssetMarkers(ast, code, {
    marker,
    resolve,
    newExpression(node, result) {
      const value = staticString(node.arguments[0]);
      if (
        node.callee.type === 'Identifier' &&
        node.callee.name === 'URL' &&
        typeof value === 'string' &&
        marker.contains(value)
      )
        result.update(
          node.start,
          node.end,
          `new URL(${marker.expression(value, resolve)})`,
        );
    },
  });
  if (injector) result.prepend(injector.imports());
  return result;
};
