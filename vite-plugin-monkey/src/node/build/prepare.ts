import {
  registerBuildResource,
  type BuildResource,
} from '../assets/resources.ts';
import { createCssResources } from '../dependencies/css-resources.ts';
import { parseResourceId } from '../dependencies/resource-modules.ts';
import type { ResolvedConfig, Rolldown } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import {
  assetModuleId,
  assetRuntimeExpression,
  assetStringExpression,
  replaceAssetMarkers,
} from '../assets/resolve.ts';
import { cssRuntimeExpression, cssModuleId } from '../runtime/css.ts';
import { analyzeModule, type ModuleAnalysis } from '../modules/transform.ts';
import { createInjector, type RuntimeBinding } from '../modules/injector.ts';
import { finalizeWorkers } from '../workers/finalize.ts';
import { workerRuntimeId } from '../workers/graph.ts';
import { workerRuntimeExpression } from '../workers/runtime.ts';

const cssModuleEntryId = cssModuleId + '-entry';
const polyfillId = '\0vite/legacy-polyfills';

export async function prepareBuild(
  plugin: Rolldown.PluginContext,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
) {
  const workerFeatures = await finalizeWorkers(context, bundle, config);
  const entryDependencies: string[] = [];
  const chunks: Rolldown.OutputChunk[] = [];
  const outputModules = new Map<
    string,
    { key: string; chunk: Rolldown.OutputChunk; analysis: ModuleAnalysis }
  >();
  const imported = new Set<string>();
  const cssResources = createCssResources();
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    for (const id of chunk.moduleIds) {
      if (!parseResourceId(id)) continue;
      const resource: BuildResource =
        plugin.getModuleInfo(id)!.meta.monkeyResource;
      registerBuildResource(context, resource);
      if (resource.loader === 'css') cssResources.add(resource.name);
    }
  }
  for (const [key, chunk] of Object.entries(bundle)) {
    if (chunk.type !== 'chunk') continue;
    const ast = plugin.parse(chunk.code);
    const source = replaceAssetMarkers(ast, chunk.code, context, bundle);
    cssResources.inline(ast, source);
    chunk.code = source.toString();
    const analysis = analyzeModule(chunk.code, chunk.fileName);
    // chunk.imports can still include tree-shaken imports.
    for (const id of analysis.imports.keys()) imported.add(id);
    outputModules.set(chunk.fileName, { key, chunk, analysis });
    if (chunk.facadeModuleId !== polyfillId) chunks.push(chunk);
    if (chunk.isEntry && chunk.facadeModuleId === polyfillId)
      entryDependencies.push(chunk.fileName);
  }
  const firstEntryChunk = chunks.find((chunk) => chunk.isEntry);
  const cssCode = Object.entries(bundle)
    .flatMap(([name, item]) => {
      if (
        item.type !== 'asset' ||
        !name.endsWith('.css') ||
        (context.config.assetPublicPath &&
          context.state.resources['asset:' + name])
      )
        return [];
      delete bundle[name];
      return [item.source.toString()];
    })
    .join('')
    .trim();
  const virtualModules = new Map<string, string>();
  const only =
    outputModules.size === 1
      ? outputModules.values().next().value?.analysis
      : undefined;
  const injector = createInjector(only?.names.identifiers, only?.declarations);
  let prelude = '';
  if (cssCode) {
    const inject = injector.use(cssModuleId, '_css');
    const text = assetStringExpression(
      ' ' + cssCode + ' ',
      context,
      bundle,
      injector,
    );
    prelude = `${inject}(${text});\n`;
    entryDependencies.push(cssModuleEntryId);
    virtualModules.set(cssModuleEntryId, injector.imports() + prelude);
  }
  const runtimeBindings = new Map<string, RuntimeBinding>();
  function bind(id: string, name: string, expression: string) {
    runtimeBindings.set(id, {
      name,
      local: injector.use(id, name),
      expression,
    });
  }
  if (cssCode || imported.has(cssModuleId))
    bind(
      cssModuleId,
      '_css',
      cssRuntimeExpression(context.config.cssInject, cssResources.runtime()),
    );
  if (imported.has(assetModuleId) || injector.has(assetModuleId, 'getAssetUrl'))
    bind(assetModuleId, 'getAssetUrl', assetRuntimeExpression);
  if (workerFeatures)
    bind(
      workerRuntimeId,
      'createWorker',
      workerRuntimeExpression(workerFeatures),
    );
  return {
    chunks,
    firstEntryChunk,
    entryDependencies,
    outputModules,
    virtualModules,
    prelude,
    runtimeBindings,
  };
}
export type PreparedBuild = Awaited<ReturnType<typeof prepareBuild>>;
