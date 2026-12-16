import { requestQuery } from '../vite/shared/requests.ts';
import type { PluginFactory } from '../vite/types.ts';
import { externalImportsFactory } from '../dependencies/imports-plugin.ts';
import { createWorkerBuildPlugin } from './build.ts';
import {
  encodeWorkerGraph,
  getWorkerGraphMarker,
  workerUrlMarker,
} from './graph.ts';

export const workerFactory: PluginFactory = (getConfig) => {
  const wrappers = new Set<string>();
  return {
    name: 'plugin-monkey:worker',
    apply: 'build',
    enforce: 'post',
    config: {
      order: 'post',
      handler(config) {
        wrappers.clear();
        const worker = (config.worker ??= {});
        const plugins = worker.plugins;
        const rolldown = (worker.rolldownOptions ??=
          worker.rollupOptions ?? {});
        const output = (rolldown.output ??= {});
        for (const item of Array.isArray(output) ? output : [output]) {
          item.codeSplitting = false;
        }
        const renderBuiltUrl = config.experimental?.renderBuiltUrl;
        return {
          worker: {
            format: 'es',
            plugins: () => [
              ...(plugins?.() ?? []),
              externalImportsFactory(getConfig),
              createWorkerBuildPlugin(
                !!getConfig().assetPublicPath,
                (graph) => {
                  wrappers.add(graph.entry);
                  return encodeWorkerGraph(graph);
                },
              ),
            ],
          },
          experimental: {
            renderBuiltUrl(filename, context) {
              if (context.type === 'asset' && wrappers.has(filename))
                return workerUrlMarker(filename);
              return renderBuiltUrl?.(filename, context);
            },
          },
        };
      },
    },
    load: {
      order: 'pre',
      handler(id) {
        const query = requestQuery(id);
        if (query.has('sharedworker'))
          throw new Error(
            '[plugin-monkey] SharedWorker is not supported in userscript builds',
          );
        if (query.has('worker') && query.has('url'))
          throw new Error(
            '[plugin-monkey] ?worker&url is not supported in userscript builds; import ?worker instead',
          );
      },
    },
    transform: {
      order: 'post',
      handler(code, id) {
        const query = requestQuery(id);
        if (!query.has('worker') || !query.has('inline')) return;
        const graph = getWorkerGraphMarker(code);
        if (!graph)
          throw new Error('[plugin-monkey] Missing inline Worker graph');
        // Keep the inline request until finalization. Vite caches by entry path,
        // so the same graph can also back a regular Worker import.
        return {
          code: `export default function WorkerWrapper(options) { return new Worker(${JSON.stringify(graph)}, options); }`,
          map: { mappings: '' },
        };
      },
    },
  };
};
