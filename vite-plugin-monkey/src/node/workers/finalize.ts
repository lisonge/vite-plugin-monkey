import type { ESTree, Rolldown } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';
import type { MonkeyContext } from '../config/context.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { assetMarker, registerAssetResource } from '../assets/resolve.ts';
import { type WorkerBuildGraph } from './build.ts';
import { chunkModuleId, compileModules } from '../modules/compile.ts';
import {
  decodeWorkerGraph,
  hasWorkerGraph,
  getWorkerUrl,
  workerRuntimeId,
  type WorkerDefinition,
} from './graph.ts';

/** Collect only referenced Worker graphs, including graphs cached by Vite watch. */
export async function finalizeWorkers(
  pluginContext: Rolldown.PluginContext,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
): Promise<boolean> {
  const graphs = new Map<string, WorkerBuildGraph>();
  const candidates = new Set<string>();
  const kept = new Set<string>();
  const definitions = new Map<string, WorkerDefinition>();
  const compiled = new Map<string, Record<string, string>>();
  let used = false;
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
    let modules = compiled.get(graph.entry);
    if (!modules) {
      modules = await compileModules(new Map(Object.entries(graph.chunks)), {
        register: graph.registerName,
      });
      compiled.set(graph.entry, modules);
    }
    const resource = (name: string) => {
      // Reuse asset registration, conflict checks and permission validation.
      registerAssetResource(name, context, bundle);
      kept.add(name);
      return name;
    };
    const value: WorkerDefinition = {
      registerName: graph.registerName,
      assetName: graph.assetName,
      entry: chunkModuleId(graph.entry),
      modules: Object.fromEntries(
        Object.entries(modules).map(([name, source]) => [
          chunkModuleId(name),
          {
            ...(context.config.assets.publicPath && !inline
              ? { resource: resource(name) }
              : { source }),
          },
        ]),
      ),
      assets: Object.fromEntries(
        Object.entries(graph.assets).map(([name, file]) => [
          name,
          {
            mime: file.mime,
            ...(context.config.assets.publicPath
              ? { resource: resource(name) }
              : { source: Buffer.from(file.source).toString('base64') }),
          },
        ]),
      ),
    };
    definitions.set(key, value);
    return value;
  };
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    const code = chunk.code;
    if (!code.includes('__MONKEY_WORKER_')) continue;
    const result = new MagicString(code);
    const createName = getSafeIdentifier('__monkeyCreateWorker', code);
    let changed = false;
    const constructors: ESTree.NewExpression[] = [];
    new Visitor({
      NewExpression(node) {
        constructors.push(node);
      },
    }).visit(pluginContext.parse(code));
    for (const node of constructors) {
      if (node.callee.type !== 'Identifier') continue;
      if (node.callee.name === 'SharedWorker') {
        throw new Error(
          '[monkey] SharedWorker is not supported in userscript builds',
        );
      }
      if (node.callee.name !== 'Worker') continue;
      const argument = node.arguments[0];
      if (!argument) continue;
      const expression = code.slice(argument.start, argument.end);
      const inline = decodeWorkerGraph(expression);
      const filename = getWorkerUrl(expression);
      const graph = inline ?? (filename ? graphs.get(filename) : undefined);
      if (!graph) {
        if (filename)
          throw new Error(`[monkey] Missing Worker graph: ${filename}`);
        continue;
      }
      const options = node.arguments[1];
      result.update(
        node.start,
        node.end,
        `${createName}(${JSON.stringify(await definition(graph, !!inline))}, ${options ? code.slice(options.start, options.end) : 'undefined'})`,
      );
      changed = used = true;
    }
    if (changed) {
      result.prepend(
        `import { createWorker as ${createName} } from ${JSON.stringify(workerRuntimeId)};\n`,
      );
      chunk.code = result.toString();
    }
    if (getWorkerUrl(chunk.code) || hasWorkerGraph(chunk.code))
      throw new Error(
        '[monkey] Worker URL escaped its constructor; use ?worker or new Worker(new URL(...))',
      );
  }
  for (const modules of compiled.values()) {
    for (const [name, source] of Object.entries(modules)) {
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
  return used;
}
