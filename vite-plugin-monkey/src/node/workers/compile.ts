import MagicString from 'magic-string';
import { parseSync, type ResolvedConfig } from 'vite';
import { rewriteAssetMarkers } from '../assets/markers.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import type { BuildResource } from '../assets/resources.ts';
import {
  isResourceImport,
  resourceImportPrefix,
} from '../dependencies/import-resource-id.ts';
import { resourceImport } from '../dependencies/import-resources.ts';
import { minifyScript } from '../build/minify.ts';
import { workerAssetMarker, type WorkerBuildGraph } from './build.ts';
import { quoteString } from '../utils/code.ts';

export interface PreparedWorker {
  source: string;
  references: string[];
  imports: BuildResource[];
}

export type WorkerRenderer = (
  names: ReadonlyMap<string, string>,
  collisions: Set<string>,
) => PreparedWorker;

export async function prepareWorker(
  graph: WorkerBuildGraph,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
): Promise<WorkerRenderer> {
  // Split asset suffixes and choose placeholders after the last minifier
  // pass, so strings such as "asset:logo.svg" + "#icon" stay separate.
  const code = await minifyScript(graph.code, config, true);
  const hasAssets = workerAssetMarker.contains(code);
  if (!hasAssets && !code.includes(resourceImportPrefix))
    return () => ({ source: code, references: [], imports: [] });
  const ast = parseSync('worker.js', code, { sourceType: 'module' }).program;
  const imports = getProgramImportNodes(ast, true)
    .filter(({ value }) => isResourceImport(value))
    .map(({ node, value }) => ({
      source: node.source,
      resource: resourceImport(value),
    }));

  // Keep the parsed module for retries when another Worker shares a renamed key.
  return (names, collisions) => {
    const references = new Set<string>();
    const reserved = [code];
    function placeholder(name: string, quote: string) {
      const key = names.get(name) ?? name;
      if (!references.has(name)) {
        const double = quoteString(key, '"');
        const single = quoteString(key, "'");
        if (
          reserved.some(
            (text) => text.includes(double) || text.includes(single),
          )
        )
          collisions.add(name);
        references.add(name);
        reserved.push(double, single);
      }
      return quoteString(key, quote);
    }
    const result = new MagicString(code);
    for (const {
      source: { start, end },
      resource: { name },
    } of imports) {
      // Oxc can print import() arguments as template literals.
      const quote = code[start];
      if (quote === '`') result.update(start, end, placeholder(name, '"'));
      else
        result.update(
          start + 1,
          end - 1,
          placeholder(name, quote).slice(1, -1),
        );
    }
    if (hasAssets) {
      rewriteAssetMarkers(
        ast,
        code,
        {
          marker: workerAssetMarker,
          resolve(file, quote) {
            if (!Object.hasOwn(graph.assets, file))
              throw new Error(`Missing Worker asset: ${file}`);
            return placeholder('asset:' + file, quote);
          },
        },
        result,
      );
    }
    return {
      source: result.toString(),
      // Later placeholders can contain earlier ones. Replace them first.
      references: [...references].reverse(),
      imports: imports.map(({ resource }) => resource),
    };
  };
}
