import type { Plugin } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';
import type { MonkeyContext } from '../config/context.ts';
import { externalImportsFactory } from '../dependencies/imports-plugin.ts';
import { createWorkerBuildPlugin } from './build.ts';
import {
  encodeWorkerGraph,
  decodeWorkerGraph,
  getWorkerGraphMarker,
  workerUrlMarker,
} from './graph.ts';

export function workerFactory(
  getContext: (root?: string) => Promise<MonkeyContext>,
): Plugin {
  const wrappers = new Set<string>();
  return {
    name: 'plugin-monkey:worker',
    apply: 'build',
    enforce: 'post',
    config: {
      order: 'post',
      handler(config) {
        wrappers.clear();
        const plugins = config.worker?.plugins;
        const renderBuiltUrl = config.experimental?.renderBuiltUrl;
        return {
          worker: {
            format: 'es',
            plugins: () => [
              ...(plugins?.() ?? []),
              externalImportsFactory(getContext),
              createWorkerBuildPlugin((graph) => {
                wrappers.add(graph.entry);
                return encodeWorkerGraph(graph);
              }),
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
        const query = new URLSearchParams(id.split('?')[1]);
        if (query.has('sharedworker'))
          throw new Error(
            '[plugin-monkey] SharedWorker is not supported in userscript builds',
          );
        if (query.has('worker') && query.has('url'))
          throw new Error(
            '[plugin-monkey] ?worker&url cannot initialize the resource bridge; import ?worker instead',
          );
      },
    },
    transform: {
      order: 'post',
      handler(code, id) {
        const query = new URLSearchParams(id.split('?')[1]);
        if (!query.has('worker') || !query.has('inline')) return;
        const graph = getWorkerGraphMarker(code);
        if (!graph)
          throw new Error('[plugin-monkey] Missing inline Worker graph');
        const inlineSource = decodeWorkerGraph(graph)?.inlineSource;
        if (inlineSource !== undefined) {
          // Vite caches by entry path, so select the native path per import here.
          const result = new MagicString(code);
          new Visitor({
            Literal(node) {
              if (typeof node.value === 'string' && node.value.includes(graph))
                result.update(
                  node.start,
                  node.end,
                  JSON.stringify(node.value.replace(graph, () => inlineSource)),
                );
            },
          }).visit(this.parse(code));
          return { code: result.toString(), map: { mappings: '' } };
        }
        // Replace Vite's module-Worker inline wrapper, including import.meta.url.
        return {
          code: `export default function WorkerWrapper(options) { return new Worker(${JSON.stringify(graph)}, options); }`,
          map: { mappings: '' },
        };
      },
    },
  };
}
