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
import type { GrantValue } from '../config/types.ts';
import { collectGrant } from '../permissions/detect.ts';
import { buildGrants, callGrant } from '../permissions/grants.ts';
import { parseResourceId } from '../dependencies/resource-modules.ts';
import { parseSync, type ResolvedConfig, type Rolldown } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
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
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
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
  const { workers, files, finalize } = collectWorkers(
    context,
    bundle,
    config,
    autoImports,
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

  const { grant } = context.config.userscript;
  const { cssInject } = context.config;
  const hasCss =
    cssCode ||
    entry.imports.includes(cssModuleId) ||
    entry.imports.includes(cssResourceModuleId);
  // The default injector can fall back to the DOM without GM_addStyle.
  const detectCssGrants =
    hasCss && (grant !== 'none' || cssInject !== defaultCssInject);
  const detected = Array.isArray(grant)
    ? undefined
    : collectGrant(
        plugin,
        entry,
        detectCssGrants ? `(${cssInject}\n)` : undefined,
        typeof grant === 'function',
      );
  let selectedGrants: GrantValue | undefined;
  // Only the optional text grant depends on the cache decision. Discover
  // URL grants from retained asset markers before committing Worker edits.
  await autoImports.resolve(
    workers,
    typeof grant === 'function'
      ? () => {
          const requested = new Set(detected).add('GM_getResourceText');
          if (
            context.config.assetPublicPath &&
            (hasAssetMarker(entry.code) ||
              hasAssetMarker(cssCode) ||
              workers.some((worker) => workerAssetMarker.contains(worker.code)))
          )
            requested.add('GM_getResourceURL');
          selectedGrants = callGrant(grant, buildGrants(context, requested));
          return (
            selectedGrants !== 'none' &&
            selectedGrants.includes('GM_getResourceText')
          );
        }
      : undefined,
  );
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
    entry,
    polyfill,
    selectedGrants,
    detected,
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
