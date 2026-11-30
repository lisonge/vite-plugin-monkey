import type { ESTree, ResolvedConfig, Rolldown } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';
import type { MonkeyContext } from '../config/context.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { assetMarker, registerAssetResource } from '../assets/resolve.ts';
import { type WorkerBuildGraph } from './build.ts';
import { chunkModuleId, compileModules } from '../modules/compile.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { identifierSource } from '../modules/names.ts';
import { minifyScript } from '../build/minify.ts';
import { isImportMetaUrl } from '../assets/markers.ts';
import { staticImportSpecifier } from '../utils/imports.ts';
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
  pluginContext: Rolldown.PluginContext,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
): Promise<WorkerRuntimeFeatures | undefined> {
  const graphs = new Map<string, WorkerBuildGraph>();
  const candidates = new Set<string>();
  const kept = new Set<string>();
  const definitions = new Map<string, WorkerDefinition>();
  const prepared = new Map<string, Awaited<ReturnType<typeof prepare>>>();
  const emittedModules = new Map<string, string>();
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
  async function prepare(graph: WorkerBuildGraph) {
    const native = graph.strategy.kind === 'native';
    const modules = native
      ? graph.chunks
      : await compileModules(new Map(Object.entries(graph.chunks)), {
          register: graph.registerName,
        });
    const importName = getSafeIdentifier(
      'importResource',
      Object.values(modules).map(identifierSource).join('\n'),
    );
    const imports = new Set<string>();
    const staticImports: Record<string, string> = {};
    let bindings: string | undefined;
    const finalModules: Record<string, string> = Object.fromEntries(
      await Promise.all(
        Object.entries(modules).map(async ([name, source]) => {
          const rewritten = rewriteResourceImports(
            source,
            importName,
            context,
            'GM_getResourceURL',
            native
              ? (name) =>
                  `__USER_WORKER_IMPORT_${Buffer.from(name).toString('hex')}__`
              : undefined,
          );
          rewritten.resources.forEach((name) => imports.add(name));
          Object.assign(staticImports, rewritten.staticImports);
          let sourceCode = rewritten.code;
          if (native && rewritten.dynamic) {
            bindings = '__USER_WORKER_BINDINGS__';
            sourceCode = `import { importResource as ${importName} } from ${JSON.stringify(bindings)};\n${sourceCode}`;
          }
          const code = await minifyScript(sourceCode, config, native);
          emittedModules.set(name, code);
          return [name, code];
        }),
      ),
    );
    return {
      native,
      finalModules,
      importName,
      imports,
      staticImports,
      bindings,
    };
  }
  const definition = async (graph: WorkerBuildGraph, inline: boolean) => {
    const key = graph.entry + (inline ? ':inline' : ':resource');
    const existing = definitions.get(key);
    if (existing) return existing;
    remember(graph);
    let result = prepared.get(graph.entry);
    if (!result) {
      result = await prepare(graph);
      prepared.set(graph.entry, result);
    }
    const {
      native,
      finalModules,
      importName,
      imports,
      staticImports,
      bindings,
    } = result;
    const resource = (name: string) => {
      // Reuse asset registration, conflict checks and permission validation.
      const resourceName = registerAssetResource(name, context, bundle);
      kept.add(name);
      return resourceName;
    };
    const files = Object.fromEntries(
      Object.entries(finalModules).map(([name, source]) => [
        chunkModuleId(name),
        {
          ...(context.config.assetPublicPath && !inline
            ? { resource: resource(name) }
            : { source }),
        },
      ]),
    );
    const value: WorkerDefinition = {
      ...(native
        ? {
            code: files[chunkModuleId(graph.entry)],
            native: true as const,
            assetName: graph.assetName,
            ...(Object.keys(staticImports).length ? { staticImports } : {}),
            ...(bindings ? { bindings } : {}),
          }
        : {
            registerName: graph.registerName,
            assetName: graph.assetName,
            ...(imports.size ? { importName } : {}),
            entry: chunkModuleId(graph.entry),
            modules: files,
          }),
      ...(imports.size ? { imports: [...imports] } : {}),
      assets: Object.fromEntries(
        Object.entries(graph.assets).map(([name, file]) => [
          name,
          {
            mime: file.mime,
            ...(context.config.assetPublicPath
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
    if (!code.includes('__USER_WORKER_') && !code.includes('import.meta'))
      continue;
    const result = new MagicString(code);
    const createName = getSafeIdentifier(
      'createWorker',
      identifierSource(code),
    );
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
        staticImportSpecifier(argument.arguments[0]) === undefined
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
      changed = used = true;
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
  for (const [name, source] of emittedModules) {
    const item = bundle[name];
    if (kept.has(name) && item?.type === 'asset') item.source = source;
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
  if (!used) return;
  return {
    registry: [...definitions.values()].some((value) => 'modules' in value),
    imports: [...definitions.values()].some((value) => value.imports?.length),
    nativeImports: [...definitions.values()].some(
      (value) => 'native' in value && !!value.imports?.length,
    ),
    assets: [...definitions.values()].some(
      (value) => Object.keys(value.assets).length,
    ),
  };
}
