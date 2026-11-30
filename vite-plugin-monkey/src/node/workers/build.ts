import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { lookup } from 'mrmime';
import type { Plugin, ResolvedConfig, Rolldown } from 'vite';
import { Visitor } from 'vite';
import { createAssetMarker, rewriteAssetMarkers } from '../assets/markers.ts';
import { identifierSource } from '../modules/names.ts';
import { getSafeIdentifier } from '../utils/code.ts';

export interface WorkerBuildAsset {
  source: string | Uint8Array;
  mime: string;
}

export interface WorkerBuildGraph {
  registerName: string;
  assetName: string;
  /** Vite entry filename; carries graph metadata until main-bundle finalization. */
  entry: string;
  /** Original self-contained ESM, for Vite's explicit inline Worker wrapper. */
  inlineSource?: string;
  /** ESM chunks with local asset lookups, compiled only when the adapter is used. */
  chunks: Record<string, string>;
  assets: Record<string, WorkerBuildAsset>;
}

const marker = createAssetMarker('WORKER_ASSET');
export const workerAssetMarker = marker.encode;

function rewriteWorkerAssets(
  pluginContext: Rolldown.PluginContext,
  code: string,
  assets: WorkerBuildGraph['assets'],
  assetName: string,
) {
  return rewriteAssetMarkers(pluginContext, code, {
    marker,
    resolve(name) {
      if (!Object.hasOwn(assets, name))
        throw new Error(`Missing Worker asset: ${name}`);
      return `${assetName}(${JSON.stringify(name)})`;
    },
    newExpression(node) {
      if (
        node.callee.type === 'Identifier' &&
        ['Worker', 'SharedWorker'].includes(node.callee.name)
      )
        throw new Error(
          'Nested Workers are not supported in userscript builds',
        );
    },
  });
}

function getInlineSource(
  context: Rolldown.PluginContext,
  chunks: Rolldown.OutputChunk[],
  assets: WorkerBuildGraph['assets'],
): string | undefined {
  if (chunks.length !== 1 || Object.keys(assets).length) return;
  const [entry] = chunks;
  if (entry.imports.length || entry.dynamicImports.length) return;
  let standalone = true;
  new Visitor({
    ImportDeclaration() {
      standalone = false;
    },
    ExportNamedDeclaration(node) {
      if (node.source) standalone = false;
    },
    ExportAllDeclaration() {
      standalone = false;
    },
    ImportExpression() {
      standalone = false;
    },
  }).visit(context.parse(entry.code));
  // Top-level await and import.meta keep their native module-Worker semantics.
  return standalone ? entry.code : undefined;
}

/** Capture Vite's Worker graph without rebuilding or compiling its modules. */
function createGraph(
  pluginContext: Rolldown.PluginContext,
  rawBundle: Rolldown.OutputBundle,
  publicAssets: WorkerBuildGraph['assets'],
): WorkerBuildGraph {
  const chunks = Object.values(rawBundle).filter(
    (item) => item.type === 'chunk',
  );
  const entries = chunks.filter((item) => item.isEntry);
  assert.equal(entries.length, 1, 'Expected exactly one Vite Worker entry');
  const assets: WorkerBuildGraph['assets'] = Object.fromEntries(
    Object.values(rawBundle)
      .filter((item) => item.type === 'asset')
      .map((item) => [
        item.fileName,
        {
          source: item.source,
          mime: lookup(item.fileName) ?? 'application/octet-stream',
        },
      ]),
  );
  for (const [name, asset] of Object.entries(publicAssets)) {
    if (
      assets[name] &&
      !Buffer.from(assets[name].source).equals(Buffer.from(asset.source))
    ) {
      throw new Error(`Conflicting Worker public asset: ${name}`);
    }
    assets[name] = asset;
  }
  const reserved = chunks
    .map((chunk) => identifierSource(chunk.code))
    .join('\n');
  const registerName = getSafeIdentifier('__monkeyRegister', reserved);
  const assetName = getSafeIdentifier('__MONKEY_WORKER_ASSET_URL__', reserved);
  const modules = Object.fromEntries(
    chunks.map((chunk) => [
      chunk.fileName,
      rewriteWorkerAssets(pluginContext, chunk.code, assets, assetName),
    ]),
  );
  return {
    registerName,
    assetName,
    entry: entries[0].fileName,
    inlineSource: getInlineSource(pluginContext, chunks, assets),
    chunks: modules,
    assets,
  };
}

/** Install through worker.plugins, after user Worker plugins. */
export function createWorkerBuildPlugin(
  onGraph: (graph: WorkerBuildGraph) => string | Promise<string>,
): Plugin {
  const publicFiles = new Set<string>();
  let publicDir = '';
  return {
    name: 'monkey:worker-build',
    apply: 'build',
    enforce: 'post',
    buildStart() {
      publicFiles.clear();
    },
    configResolved(config) {
      publicDir = config.publicDir;
      const renderBuiltUrl = config.experimental.renderBuiltUrl;
      // The worker config initially shares this object with the main config.
      const experimental: ResolvedConfig['experimental'] = {
        ...config.experimental,
        renderBuiltUrl(filename, context) {
          if (context.type === 'asset') return workerAssetMarker(filename);
          if (context.type === 'public') {
            // Public URLs include suffixes; emitted asset filenames do not.
            const suffixIndex = filename.search(/[?#]/);
            const file =
              suffixIndex < 0 ? filename : filename.slice(0, suffixIndex);
            publicFiles.add(file);
            return (
              workerAssetMarker(file) +
              (suffixIndex < 0 ? '' : filename.slice(suffixIndex))
            );
          }
          return renderBuiltUrl?.(filename, context);
        },
      };
      const build = {
        ...config.build,
        modulePreload: false as const,
        target: 'esnext',
      };
      Object.assign(config, {
        experimental,
        build,
        environments: {
          ...config.environments,
          client: {
            ...config.environments.client,
            build: {
              ...config.environments.client.build,
              modulePreload: false,
              target: 'esnext',
            },
          },
        },
      });
    },
    resolveId: {
      order: 'pre',
      handler(source) {
        if (source === '$' || source === 'vite-plugin-monkey/client') {
          throw new Error(
            'GM APIs are not available inside Workers; use postMessage to request application data from the userscript',
          );
        }
      },
    },
    load: {
      order: 'pre',
      handler(id) {
        if (/[?&](?:worker|sharedworker)(?:[&=]|$)/.test(id)) {
          throw new Error(
            'Nested Workers are not supported in userscript builds',
          );
        }
      },
    },
    generateBundle: {
      order: 'post',
      async handler(_, rawBundle) {
        const publicAssets: WorkerBuildGraph['assets'] = {};
        if (publicFiles.size) {
          assert.ok(publicDir, 'Worker public assets require publicDir');
          const root = await fs.realpath(publicDir);
          for (const filename of publicFiles) {
            const target = path.resolve(root, filename);
            const relative = path.relative(root, target);
            if (
              relative.startsWith('..' + path.sep) ||
              relative === '..' ||
              path.isAbsolute(relative)
            ) {
              throw new Error(
                `Worker public asset escapes publicDir: ${filename}`,
              );
            }
            const resolved = await fs.realpath(target);
            const realRelative = path.relative(root, resolved);
            if (
              realRelative.startsWith('..' + path.sep) ||
              realRelative === '..' ||
              path.isAbsolute(realRelative)
            ) {
              throw new Error(
                `Worker public asset escapes publicDir: ${filename}`,
              );
            }
            this.addWatchFile(target);
            this.addWatchFile(resolved);
            const source = await fs.readFile(resolved);
            publicAssets[filename] = {
              source,
              mime: lookup(filename) ?? 'application/octet-stream',
            };
          }
        }
        const graph = createGraph(this, rawBundle, publicAssets);
        const entry = rawBundle[graph.entry];
        assert.ok(entry?.type === 'chunk');
        entry.code = await onGraph(graph);
        entry.imports = [];
        entry.dynamicImports = [];
        entry.map = null;
        for (const [filename, output] of Object.entries(rawBundle)) {
          if (output.type === 'chunk' && output !== entry)
            delete rawBundle[filename];
        }
        for (const [fileName, source] of Object.entries(graph.chunks)) {
          // The entry transports the graph through Vite. Finalization replaces
          // it with registered code for resource mode, or removes it for inline mode.
          if (fileName === graph.entry) continue;
          this.emitFile({ type: 'asset', fileName, source });
        }
        for (const [fileName, asset] of Object.entries(publicAssets)) {
          if (!rawBundle[fileName])
            this.emitFile({ type: 'asset', fileName, source: asset.source });
        }
      },
    },
  };
}
