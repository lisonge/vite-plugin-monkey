import { registerBuildResource } from '../assets/resources.ts';
import { parseResourceId } from '../dependencies/resource-modules.ts';
import type { ResolvedConfig, Rolldown } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import {
  assetStringExpression,
  replaceAssetMarkers,
} from '../assets/resolve.ts';
import {
  getCssModuleCode,
  getCssRuntimeCode,
  cssModuleId,
} from '../runtime/css.ts';
import { finalizeWorkers } from '../workers/finalize.ts';
import { workerRuntimeId } from '../workers/graph.ts';
import { workerRuntimeModule } from '../workers/runtime.ts';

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
    { key: string; chunk: Rolldown.OutputChunk }
  >();
  for (const [key, chunk] of Object.entries(bundle)) {
    if (chunk.type !== 'chunk') continue;
    chunk.code = replaceAssetMarkers(plugin, chunk.code, context, bundle);
    for (const id of chunk.moduleIds) {
      if (parseResourceId(id))
        registerBuildResource(
          context,
          plugin.getModuleInfo(id)!.meta.monkeyResource,
        );
    }
    outputModules.set(chunk.fileName, { key, chunk });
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
  if (cssCode) entryDependencies.push(cssModuleEntryId);
  const virtualModules = new Map<string, string>();
  const cssInjection = cssCode
    ? `_css(${assetStringExpression(' ' + cssCode + ' ', context, bundle)});`
    : '';
  if (cssCode || chunks.some((chunk) => chunk.imports.includes(cssModuleId)))
    virtualModules.set(cssModuleId, getCssModuleCode(context.config.cssInject));
  if (cssCode)
    virtualModules.set(
      cssModuleEntryId,
      `import { _css } from '${cssModuleId}'; ${cssInjection}`,
    );
  const runtimeGlobals: Record<string, string> = {};
  if (workerFeatures) {
    runtimeGlobals[workerRuntimeId] = workerRuntimeModule(workerFeatures);
  }
  const cssPrelude = cssCode
    ? `(function () {\n${getCssRuntimeCode(context.config.cssInject)}\n${cssInjection}\n})();\n`
    : '';
  return {
    chunks,
    firstEntryChunk,
    entryDependencies,
    outputModules,
    virtualModules,
    cssPrelude,
    runtimeGlobals,
  };
}
export type PreparedBuild = Awaited<ReturnType<typeof prepareBuild>>;
