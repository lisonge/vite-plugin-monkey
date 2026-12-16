import { isOutside } from '../utils/files.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Plugin, ResolvedConfig, Rolldown } from 'vite';
import { Visitor } from 'vite';
import { createAssetMarker } from '../assets/markers.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import { isResourceImport } from '../dependencies/import-resource-id.ts';

export interface WorkerBuildGraph {
  /** Vite entry filename; carries graph metadata until main-bundle finalization. */
  entry: string;
  code: string;
  /** External files keep only their key. Inline files carry Base64 data. */
  assets: Record<string, string>;
}

export const workerAssetMarker = createAssetMarker('worker-asset');

/** Capture the single ESM entry and its assets for finalization. */
function createGraph(
  pluginContext: Rolldown.PluginContext,
  rawBundle: Rolldown.OutputBundle,
  publicAssets: Record<string, Buffer>,
  external: boolean,
): WorkerBuildGraph {
  const chunks = Object.values(rawBundle).filter(
    (item) => item.type === 'chunk',
  );
  assert.ok(
    chunks.length === 1 && chunks[0].isEntry,
    '[plugin-monkey] Expected one Worker entry chunk',
  );
  const entry = chunks[0];
  const encode = (source: string | Uint8Array) =>
    external ? '' : Buffer.from(source).toString('base64');
  const assets: WorkerBuildGraph['assets'] = Object.create(null);
  for (const item of Object.values(rawBundle))
    if (item.type === 'asset') assets[item.fileName] = encode(item.source);
  for (const [name, source] of Object.entries(publicAssets)) {
    const existing = rawBundle[name];
    if (
      existing?.type === 'asset' &&
      !source.equals(Buffer.from(existing.source))
    )
      throw new Error(`Conflicting Worker public asset: ${name}`);
    assets[name] = encode(source);
  }
  const ast = pluginContext.parse(entry.code);
  new Visitor({
    NewExpression(node) {
      if (
        node.callee.type === 'Identifier' &&
        ['Worker', 'SharedWorker'].includes(node.callee.name)
      )
        throw new Error(
          'Nested Workers are not supported in userscript builds',
        );
    },
  }).visit(ast);
  for (const { value } of getProgramImportNodes(ast, true)) {
    if (isResourceImport(value)) continue;
    if (!/^(?:https?:|data:|blob:)/i.test(value))
      throw new Error(
        '[plugin-monkey] Unresolved module: ' +
          value +
          ' from ' +
          entry.fileName,
      );
  }
  return {
    entry: entry.fileName,
    code: entry.code,
    assets,
  };
}

/** Install through worker.plugins, after user Worker plugins. */
export function createWorkerBuildPlugin(
  external: boolean,
  onGraph: (graph: WorkerBuildGraph) => string | Promise<string>,
): Plugin {
  const publicFiles = new Set<string>();
  let publicDir = '';
  return {
    name: 'plugin-monkey:worker-build',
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
          if (context.type === 'asset')
            return workerAssetMarker.encode(filename);
          if (context.type === 'public') {
            // Public URLs include suffixes; emitted asset filenames do not.
            const suffixIndex = filename.search(/[?#]/);
            const file =
              suffixIndex < 0 ? filename : filename.slice(0, suffixIndex);
            publicFiles.add(file);
            return (
              workerAssetMarker.encode(file) +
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
        if (source === '$') {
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
        const publicAssets: Record<string, Buffer> = {};
        if (publicFiles.size) {
          assert.ok(publicDir, 'Worker public assets require publicDir');
          const root = await fs.realpath(publicDir);
          for (const filename of publicFiles) {
            const target = path.resolve(root, filename);
            const checkPath = (file: string) => {
              if (isOutside(path.relative(root, file)))
                throw new Error(
                  `Worker public asset escapes publicDir: ${filename}`,
                );
            };
            checkPath(target);
            const resolved = await fs.realpath(target);
            checkPath(resolved);
            this.addWatchFile(target);
            this.addWatchFile(resolved);
            publicAssets[filename] = await fs.readFile(resolved);
          }
        }
        const graph = createGraph(this, rawBundle, publicAssets, external);
        const entry = rawBundle[graph.entry];
        assert.ok(entry?.type === 'chunk');
        entry.code = await onGraph(graph);
        entry.imports = [];
        entry.dynamicImports = [];
        entry.map = null;
        for (const [fileName, source] of Object.entries(publicAssets)) {
          if (!rawBundle[fileName])
            this.emitFile({ type: 'asset', fileName, source });
        }
      },
    },
  };
}
