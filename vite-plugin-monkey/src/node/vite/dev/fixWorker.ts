import type { Plugin } from 'vite';
import { Visitor } from 'vite';
import MagicString from 'magic-string';

const getWorkerConstructor = (
  id: string,
): 'Worker' | 'SharedWorker' | undefined => {
  const queryIndex = id.indexOf('?');
  if (queryIndex === -1) return;
  const query = new URLSearchParams(id.slice(queryIndex + 1));
  if (query.has('url')) return;
  if (query.has('worker')) return 'Worker';
  if (query.has('sharedworker')) return 'SharedWorker';
};

const createModuleWorker = `function(Constructor, entry, options) {
  const url = URL.createObjectURL(new Blob([
    'URL.revokeObjectURL(import.meta.url);import ' + JSON.stringify(entry.href) + ';',
  ], { type: 'text/javascript' }));
  try {
    const worker = new Constructor(url, options);
    worker.addEventListener('error', () => URL.revokeObjectURL(url), { once: true });
    return worker;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}`;

const workerWrapper = (constructor: 'Worker' | 'SharedWorker') =>
  constructor === 'Worker'
    ? `export default function WorkerWrapper(options) {
  return (${createModuleWorker})(Worker,
    new URL('?worker_file&type=module', import.meta['url']),
    { ...options, type: 'module' },
  );
}`
    : `
const dataUri = \`data:text/javascript;charset=utf-8,\${encodeURIComponent(
  \`import \${JSON.stringify(
    new URL('?worker_file&type=module', import.meta['url']).href,
  )};\`,
)}\`;

export default function WorkerWrapper(options) {
  return new ${constructor}(dataUri, {
    type: 'module',
    name: options?.name,
  });
}
`.trimStart();

export const fixWorkerFactory = (): Plugin => {
  // https://github.com/lisonge/vite-plugin-monkey/issues/217
  return {
    name: 'plugin-monkey:fixWorker',
    enforce: 'pre',
    apply: 'serve',
    load(id) {
      const constructor = getWorkerConstructor(id);
      if (constructor) return workerWrapper(constructor);
    },
    transform: {
      // Let Vite resolve new URL('./worker', import.meta.url) and its type first.
      order: 'post',
      handler(code, _id, options) {
        if (options?.ssr || !code.includes('worker_file&type=module')) return;
        const result = new MagicString(code);
        new Visitor({
          NewExpression(node) {
            if (
              node.callee.type !== 'Identifier' ||
              node.callee.name !== 'Worker'
            )
              return;
            const url = node.arguments[0];
            if (
              url?.type !== 'NewExpression' ||
              url.callee.type !== 'Identifier' ||
              url.callee.name !== 'URL'
            )
              return;
            const source = url.arguments[0];
            if (
              source?.type !== 'Literal' ||
              typeof source.value !== 'string' ||
              !/[?&]worker_file&type=module(?:&|$)/.test(source.value)
            )
              return;
            // Preserve the page's origin so Workers can import its blob URLs too.
            result.update(
              node.start,
              node.end,
              `(${createModuleWorker})(Worker, ${code.slice(url.start, node.end - 1)})`,
            );
          },
        }).visit(this.parse(code));
        if (result.hasChanged())
          return {
            code: result.toString(),
            map: result.generateMap({ hires: true }),
          };
      },
    },
  };
};
