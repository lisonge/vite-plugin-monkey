import type { ESTree, ResolvedConfig, Rolldown } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';
import { lookup } from 'mrmime';
import type { MonkeyContext } from '../config/context.ts';
import type { AutoImports } from '../dependencies/auto-imports.ts';
import { autoImportPrefix } from '../dependencies/import-resource-id.ts';
import { createInjector, type Injector } from '../modules/injector.ts';
import { stringifyLiteral } from '../runtime/serialize.ts';
import { registerBuildResource, resourceName } from '../assets/resources.ts';
import { assetMarker, registerAssetResource } from '../assets/resolve.ts';
import { type WorkerBuildGraph } from './build.ts';
import { parseSync } from 'vite';
import { createNameAllocator } from '../ast/names.ts';
import {
  prepareWorker,
  type PreparedWorker,
  type WorkerRenderer,
} from './compile.ts';
import { isImportMetaUrl } from '../assets/markers.ts';
import { staticString } from '../ast/imports.ts';
import {
  assetExtension,
  type WorkerAssets,
  type WorkerRuntimeFeatures,
} from './runtime.ts';
import {
  decodeWorkerGraph,
  hasWorkerGraph,
  getWorkerUrl,
  workerRuntimeId,
  type WorkerDefinition,
} from './graph.ts';

/** Collect only referenced Worker graphs, including graphs cached by Vite watch. */
export function collectWorkers(
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
  autoImports: AutoImports,
) {
  const graphs = new Map<string, WorkerBuildGraph>();
  const candidates = new Set<string>();
  const kept = new Set<string>();
  const definitions = new Map<string, WorkerDefinition>();
  const prepared = new Map<string, PreparedWorker>();
  const used = new Map<string, WorkerBuildGraph>();
  const pending: Array<() => void> = [];
  const remember = (graph: WorkerBuildGraph) => {
    graphs.set(graph.entry, graph);
    candidates.add(graph.entry);
    Object.keys(graph.assets).forEach((name) => candidates.add(name));
  };
  for (const item of Object.values(bundle)) {
    if (item.type !== 'asset' || typeof item.source !== 'string') continue;
    const graph = decodeWorkerGraph(item.source);
    if (graph) remember(graph);
  }
  const resource = (
    name: string,
    grant: 'GM_getResourceText' | 'GM_getResourceURL',
  ) => {
    kept.add(name);
    return registerAssetResource(name, context, bundle, grant);
  };
  const definition = (graph: WorkerBuildGraph, inline: boolean) => {
    const key =
      graph.entry +
      (inline && context.config.assetPublicPath ? ':inline' : ':resource');
    const existing = definitions.get(key);
    if (existing !== undefined) return existing;
    const { source, references } = prepared.get(graph.entry)!;
    const value: WorkerDefinition = {
      id: definitions.size,
      code:
        context.config.assetPublicPath && !inline
          ? { resource: resource(graph.entry, 'GM_getResourceText') }
          : source,
      dependencies: references.length
        ? references.map((name) => resourceName(context, name))
        : undefined,
    };
    definitions.set(key, value);
    return value;
  };
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    const code = chunk.code;
    const hasAutoImports = code.includes(autoImportPrefix);
    const hasWorkers =
      code.includes('__monkey-worker-') || code.includes('import.meta');
    if (!hasAutoImports && !hasWorkers) continue;
    const result = new MagicString(code);
    const ast = parseSync('module.js', code, { sourceType: 'module' }).program;
    if (hasAutoImports) autoImports.collect(ast, result);
    let injector: Injector | undefined;
    const constructors: ESTree.NewExpression[] = [];
    if (hasWorkers)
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
      if (!used.has(graph.entry)) {
        remember(graph);
        used.set(graph.entry, graph);
      }
      injector ??= createInjector(createNameAllocator(ast));
      const createName = injector.use(workerRuntimeId, 'createWorker');
      pending.push(() => {
        const value = definition(graph, !!inline);
        result.update(
          node.start,
          node.end,
          `${createName}(${stringifyLiteral(value)}, ${options ? result.slice(options.start, options.end) : 'undefined'})`,
        );
      });
    }
    pending.push(() => {
      if (result.hasChanged())
        chunk.code = (injector?.imports() ?? '') + result.toString();
      if (getWorkerUrl(chunk.code) || hasWorkerGraph(chunk.code))
        throw new Error(
          '[plugin-monkey] Worker URL escaped its constructor; use ?worker or new Worker(new URL(...))',
        );
    });
  }

  return { workers: [...used.values()], files: candidates, finalize };

  async function finalize(): Promise<WorkerRuntimeFeatures | undefined> {
    const renderers = new Map<string, WorkerRenderer>();
    for (const [entry, graph] of used)
      renderers.set(entry, await prepareWorker(graph, config));

    // Check each key in every Worker that references it before emitting any
    // constructor. An unrelated dependency keeps its original name.
    if (renderers.size) {
      const reserved = new Set([
        ...Object.keys(context.config.userscript.resource ?? {}),
        ...Object.values(context.config.externalResources).map(
          ({ name }) => name,
        ),
        ...Object.keys(context.config.externalImports).map(
          (id) => 'import:' + id,
        ),
        ...Object.keys(bundle).map((file) => 'asset:' + file),
      ]);
      const names = context.state.renamedResources;
      for (;;) {
        const collisions = new Set<string>();
        for (const [entry, render] of renderers)
          prepared.set(entry, render(names, collisions));
        if (!collisions.size) break;
        for (const name of collisions) {
          let n = 0;
          while (reserved.has(name + ':' + n)) n++;
          const key = name + ':' + n;
          reserved.add(key);
          names.set(name, key);
        }
      }
    }
    let assets: WorkerAssets | undefined;
    for (const [entry, { imports, references }] of prepared) {
      for (const module of imports) registerBuildResource(context, module);
      const files = graphs.get(entry)!.assets;
      for (const name of references) {
        if (!name.startsWith('asset:')) continue;
        const file = name.slice('asset:'.length);
        assets ??= { mimeTypes: {} };
        const mime = lookup(file);
        if (mime) assets.mimeTypes[assetExtension(name)] = mime;
        if (context.config.assetPublicPath) {
          if (!kept.has(file)) resource(file, 'GM_getResourceURL');
        } else {
          (assets.inline ??= {})[resourceName(context, name)] ??= files[file];
        }
      }
    }
    for (const apply of pending) apply();
    for (const [entry, { source }] of prepared) {
      const item = bundle[entry];
      if (kept.has(entry) && item?.type === 'asset') item.source = source;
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
    return {
      entries: [...definitions.values()].some(
        ({ code }) => typeof code !== 'string',
      ),
      imports: [...prepared.values()].some(({ imports }) => imports.length > 0),
      assets,
    };
  }
}
