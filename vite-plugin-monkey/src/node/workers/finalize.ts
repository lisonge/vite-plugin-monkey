import type { ESTree, ResolvedConfig, Rolldown } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';
import type { MonkeyContext } from '../config/context.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { assetMarker, registerAssetResource } from '../assets/resolve.ts';
import { type WorkerBuildGraph } from './build.ts';
import { parseSync } from 'vite';
import { collectNames } from '../modules/names.ts';
import {
  prepareWorkerModules,
  createWorkerDefinition,
  type PreparedWorker,
} from './compile.ts';
import { isImportMetaUrl } from '../assets/markers.ts';
import { staticString } from '../ast/imports.ts';
import type { WorkerRuntimeFeatures } from './runtime.ts';
import {
  decodeWorkerGraph,
  hasWorkerGraph,
  getWorkerUrl,
  workerRuntimeId,
  type WorkerDefinition,
} from './graph.ts';

/** Collect only referenced Worker graphs, including graphs cached by Vite watch. */
export async function finalizeWorkers(
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
): Promise<WorkerRuntimeFeatures | undefined> {
  const graphs = new Map<string, WorkerBuildGraph>();
  const candidates = new Set<string>();
  const kept = new Set<string>();
  const definitions = new Map<string, WorkerDefinition>();
  const prepared = new Map<string, PreparedWorker>();
  const remember = (graph: WorkerBuildGraph) => {
    graphs.set(graph.entry, graph);
    Object.keys(graph.chunks).forEach((name) => candidates.add(name));
    Object.keys(graph.assets).forEach((name) => candidates.add(name));
  };
  for (const item of Object.values(bundle)) {
    if (item.type !== 'asset' || typeof item.source !== 'string') continue;
    const graph = decodeWorkerGraph(item.source);
    if (graph) remember(graph);
  }
  const definition = async (graph: WorkerBuildGraph, inline: boolean) => {
    const key = graph.entry + (inline ? ':inline' : ':resource');
    const existing = definitions.get(key);
    if (existing) return existing;
    remember(graph);
    let result = prepared.get(graph.entry);
    if (!result) {
      result = await prepareWorkerModules(graph, context, config);
      prepared.set(graph.entry, result);
    }
    const resource = (name: string) => {
      // Reuse asset registration, conflict checks and permission validation.
      const resourceName = registerAssetResource(name, context, bundle);
      kept.add(name);
      return resourceName;
    };
    const value = createWorkerDefinition(
      graph,
      result,
      inline,
      context.config.assetPublicPath ? resource : undefined,
    );
    definitions.set(key, value);
    return value;
  };
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    const code = chunk.code;
    if (!code.includes('__monkey-worker-') && !code.includes('import.meta'))
      continue;
    const result = new MagicString(code);
    const ast = parseSync('module.js', code, { sourceType: 'module' }).program;
    const createName = getSafeIdentifier(
      'createWorker',
      collectNames(code, ast).source,
    );
    let changed = false;
    const constructors: ESTree.NewExpression[] = [];
    new Visitor({
      NewExpression(node) {
        constructors.push(node);
      },
    }).visit(ast);
    for (const node of constructors) {
      if (node.callee.type !== 'Identifier') continue;
      if (node.callee.name === 'SharedWorker') {
        throw new Error(
          '[plugin-monkey] SharedWorker is not supported in userscript builds',
        );
      }
      if (node.callee.name !== 'Worker') continue;
      const argument = node.arguments[0];
      if (!argument) continue;
      if (
        argument.type === 'NewExpression' &&
        argument.callee.type === 'Identifier' &&
        argument.callee.name === 'URL' &&
        argument.arguments.length === 2 &&
        isImportMetaUrl(argument.arguments[1]) &&
        staticString(argument.arguments[0]) === undefined
      ) {
        // A userscript has no module base. Runtime Worker overrides must be
        // absolute URLs (including blob:); URL still rejects relative values.
        result.remove(argument.arguments[0].end, argument.end - 1);
      }
      const expression = code.slice(argument.start, argument.end);
      const inline = decodeWorkerGraph(expression);
      const filename = getWorkerUrl(expression);
      const graph = inline ?? (filename ? graphs.get(filename) : undefined);
      if (!graph) {
        if (filename)
          throw new Error(`[plugin-monkey] Missing Worker graph: ${filename}`);
        continue;
      }
      const options = node.arguments[1];
      result.update(
        node.start,
        node.end,
        `${createName}(${JSON.stringify(await definition(graph, !!inline))}, ${options ? code.slice(options.start, options.end) : 'undefined'})`,
      );
      changed = true;
    }
    if (changed) {
      result.prepend(
        `import { createWorker as ${createName} } from ${JSON.stringify(workerRuntimeId)};\n`,
      );
    }
    if (result.hasChanged()) chunk.code = result.toString();
    if (getWorkerUrl(chunk.code) || hasWorkerGraph(chunk.code))
      throw new Error(
        '[plugin-monkey] Worker URL escaped its constructor; use ?worker or new Worker(new URL(...))',
      );
  }
  for (const { finalModules } of prepared.values()) {
    for (const [name, source] of Object.entries(finalModules)) {
      const item = bundle[name];
      if (kept.has(name) && item?.type === 'asset') item.source = source;
    }
  }
  for (const name of candidates) {
    const item = bundle[name];
    if (item?.type !== 'asset') continue;
    if (kept.has(name)) continue;
    // Main-thread imports may also reference the same resource asset.
    if (
      Object.values(bundle).some(
        (chunk) =>
          chunk.type === 'chunk' && chunk.code.includes(assetMarker(name)),
      )
    )
      continue;
    delete bundle[name];
  }
  if (!definitions.size) return;
  const workers = Array.from(definitions.values());
  const imports = workers.some((value) => value.imports?.length);
  return {
    resources: kept.size > 0 || imports,
    registry: workers.some((value) => 'modules' in value),
    imports,
    nativeImports: workers.some(
      (value) => 'native' in value && !!value.imports?.length,
    ),
    assets: workers.some((value) => Object.keys(value.assets).length),
  };
}
