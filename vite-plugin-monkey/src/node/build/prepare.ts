import {
  registerBuildResource,
  type BuildResource,
} from '../assets/resources.ts';
import { prepareResourceCalls } from '../dependencies/css-resources.ts';
import { createAutoImports } from '../dependencies/auto-imports.ts';
import {
  cssModuleId,
  cssResourceModuleId,
  defaultCssInject,
} from '../runtime/css.ts';
import { workerAssetMarker } from '../workers/build.ts';
import { getDependencyResolver } from '../dependencies/resolve.ts';
import { collectGrant } from '../permissions/detect.ts';
import { createBuildGrants } from '../permissions/grants.ts';
import { parseResourceId } from '../dependencies/resource-modules.ts';
import { parseSync, type Rolldown } from 'vite';
import type { BuildContext } from '../config/context.ts';
import {
  assetStringExpression,
  assetMarker,
  hasAssetMarker,
  replaceAssetMarkers,
} from '../assets/resolve.ts';
import { analyzeModule } from '../modules/transform.ts';
import { collectWorkers } from '../workers/finalize.ts';

const polyfillId = '\0vite/legacy-polyfills';

export async function prepareBuild(
  plugin: Rolldown.PluginContext,
  context: BuildContext,
  bundle: Rolldown.OutputBundle,
) {
  const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
  const polyfill = chunks.find((chunk) => chunk.facadeModuleId === polyfillId);
  const entries = chunks.filter((chunk) => chunk !== polyfill);
  if (entries.length !== 1 || !entries[0].isEntry)
    throw new Error(
      '[plugin-monkey] Expected one userscript entry chunk, received: ' +
        entries.map((chunk) => chunk.fileName).join(', '),
    );
  const entry = entries[0];
  for (const chunk of chunks) {
    for (const id of chunk.moduleIds) {
      if (!parseResourceId(id)) continue;
      const resource: BuildResource =
        plugin.getModuleInfo(id)!.meta.monkeyResource;
      registerBuildResource(context, resource);
    }
  }
  const autoImports = createAutoImports(
    plugin,
    context.config,
    getDependencyResolver(plugin.environment, context.config.entry),
  );
  const readable = !plugin.environment.config.build.minify;
  const { workers, files, finalize } = collectWorkers(
    context,
    bundle,
    autoImports,
    readable,
  );
  const cssCode = Object.entries(bundle)
    .flatMap(([name, item]) => {
      if (
        item.type !== 'asset' ||
        !name.endsWith('.css') ||
        files.has(name) ||
        entry.code.includes(assetMarker(name))
      )
        return [];
      delete bundle[name];
      return [item.source.toString()];
    })
    .join('')
    .trim();

  const { cssInject } = context.config;
  const hasCss =
    !!cssCode ||
    entry.imports.includes(cssModuleId) ||
    entry.imports.includes(cssResourceModuleId);
  const detected = collectGrant(
    plugin,
    entry.code,
    hasCss && cssInject !== defaultCssInject ? `(${cssInject}\n)` : undefined,
    context.config.userscript.grant !== undefined,
  );
  const grants = createBuildGrants(context, detected, {
    defaultCss: hasCss && cssInject === defaultCssInject,
    hasExternalAssets: () =>
      !!context.config.assetPublicPath &&
      (hasAssetMarker(entry.code) ||
        hasAssetMarker(cssCode) ||
        workers.some((worker) => workerAssetMarker.contains(worker.code))),
  });
  await autoImports.resolve(workers, grants.allowAutoCache);
  const workerFeatures = await finalize();
  const ast = parseSync(entry.fileName, entry.code, {
    sourceType: 'module',
  }).program;
  const source = replaceAssetMarkers(ast, entry.code, context, bundle);
  const cssCalls = prepareResourceCalls(ast, source);
  entry.code = source.toString();
  const analysis = analyzeModule(
    entry.code,
    entry.fileName,
    source.hasChanged() ? undefined : ast,
  );
  let cssAssets = false;
  let beforeEntry = '';
  if (cssCode) {
    const text = assetStringExpression(
      ' ' + cssCode + ' ',
      context,
      bundle,
      () => {
        cssAssets = true;
        return analysis.runtimeName + '.asset';
      },
    );
    beforeEntry = `${analysis.runtimeName}.css(${text});\n`;
  }
  const css =
    cssCode || cssCalls
      ? {
          inject: cssInject,
          calls: cssCalls,
          extracted: !!cssCode,
        }
      : undefined;
  return {
    readable,
    entry,
    polyfill,
    grants,
    analysis,
    beforeEntry,
    runtime: {
      cssAssets,
      css,
      worker: workerFeatures,
    },
  };
}
export type PreparedBuild = Awaited<ReturnType<typeof prepareBuild>>;
