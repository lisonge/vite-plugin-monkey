import type { ResolvedConfig } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import type { WorkerBuildGraph } from './build.ts';
import type { WorkerDefinition } from './graph.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { chunkModuleId, compileModules } from '../modules/compile.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { identifierSource } from '../modules/names.ts';
import { minifyScript } from '../build/minify.ts';

export async function prepareWorkerModules(
  graph: WorkerBuildGraph,
  context: MonkeyContext,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
) {
  const native = graph.strategy.kind === 'native';
  const modules = native
    ? graph.chunks
    : await compileModules(new Map(Object.entries(graph.chunks)), {
        register: graph.registerName,
      });
  let importName: string | undefined;
  const getLoader = () =>
    (importName ??= getSafeIdentifier(
      'importResource',
      Object.values(modules).map(identifierSource).join('\n'),
    ));
  const imports = new Set<string>();
  const staticImports: Record<string, string> = {};
  let bindings: string | undefined;
  const finalModules: Record<string, string> = Object.fromEntries(
    await Promise.all(
      Object.entries(modules).map(async ([name, source]) => {
        const rewritten = rewriteResourceImports(
          source,
          context,
          'GM_getResourceURL',
          getLoader,
          native
            ? (name) =>
                `__monkey-worker-import-${Buffer.from(name).toString('hex')}__`
            : undefined,
        );
        let sourceCode = source;
        if (rewritten) {
          rewritten.resources.forEach((name) => imports.add(name));
          Object.assign(staticImports, rewritten.staticImports);
          sourceCode = rewritten.code;
          if (native && rewritten.loader) {
            bindings = '__monkey-worker-bindings__';
            sourceCode = `import { importResource as ${rewritten.loader} } from ${JSON.stringify(bindings)};\n${sourceCode}`;
          }
        }
        const code = await minifyScript(sourceCode, config, native);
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

export type PreparedWorker = Awaited<ReturnType<typeof prepareWorkerModules>>;

export function createWorkerDefinition(
  graph: WorkerBuildGraph,
  {
    native,
    finalModules,
    importName,
    imports,
    staticImports,
    bindings,
  }: PreparedWorker,
  inline: boolean,
  resource?: (name: string) => string,
): WorkerDefinition {
  const files = Object.fromEntries(
    Object.entries(finalModules).map(([name, source]) => [
      chunkModuleId(name),
      resource && !inline ? { resource: resource(name) } : { source },
    ]),
  );
  const entry = chunkModuleId(graph.entry);
  return {
    ...(native
      ? {
          code: files[entry],
          native: true as const,
          ...(Object.keys(staticImports).length ? { staticImports } : {}),
          ...(bindings ? { bindings } : {}),
        }
      : {
          registerName: graph.registerName,
          ...(imports.size ? { importName } : {}),
          entry,
          modules: files,
        }),
    assetName: graph.assetName,
    ...(imports.size ? { imports: [...imports] } : {}),
    assets: Object.fromEntries(
      Object.entries(graph.assets).map(([name, file]) => [
        name,
        {
          mime: file.mime,
          ...(resource
            ? { resource: resource(name) }
            : { source: Buffer.from(file.source).toString('base64') }),
        },
      ]),
    ),
  };
}
