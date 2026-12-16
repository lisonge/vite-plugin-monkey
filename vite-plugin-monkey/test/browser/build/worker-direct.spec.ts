import monkey from '../../../src/node/index.ts';
import { test, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

const url = 'https://cdn.example.test/worker-module.js';

test('plain and cached Workers both run their entry directly without a channel', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import Plain from './plain.js?worker';
      import Cached from './cached.js?worker';
      function run(W) {
        return new Promise((resolve, reject) => {
          const worker = new W();
          worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
        });
      }
      globalThis.result = Promise.all([run(Plain), run(Cached)]);`,
    'plain.js': `self.postMessage(self.location.href === import.meta.url);`,
    'cached.js': `import { answer } from 'cached'; self.postMessage([self.location.href === import.meta.url, answer]);`,
  });
  const script = await project.buildScript({
    externalImports: { cached: { url, resource: true } },
  });
  expect(script.code).not.toMatch(
    /MessageChannel|bootstrap|suffix(?:es)?["']?\s*:/,
  );
  await userscript.runBuilt(script, [script], {
    cachedResources: { [url]: 'export const answer = 42;' },
  });
  expect(await page.evaluate('result')).toEqual([true, [true, 42]]);
  expect(diagnostics.errors).toEqual([]);
});

for (const longFirst of [false, true]) {
  test(`nested Worker import specifiers resolve independently: longFirst=${longFirst}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    const imports = [
      `import short from 'vue';`,
      `import long from "wrapper'import:vue'";`,
    ];
    if (longFirst) imports.reverse();
    await project.write({
      'main.js': `import W from './worker.js?worker';
        globalThis.result = new Promise((resolve, reject) => {
          const worker = new W();
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
        });`,
      'worker.js': imports.join('\n') + '\nself.postMessage([short, long]);',
    });
    const wrapper = 'https://cdn.example.test/wrapper.js';
    const script = await project.buildScript({
      externalImports: {
        vue: { url, resource: true },
        "wrapper'import:vue'": { url: wrapper, resource: true },
      },
    });
    await userscript.runBuilt(script, [script], {
      cachedResources: {
        [url]: 'export default "short";',
        [wrapper]: 'export default "long";',
      },
    });
    expect(await page.evaluate('result')).toEqual(['short', 'long']);
    expect(diagnostics.errors).toEqual([]);
  });
}

test('Terser single quotes survive Worker placeholder and Blob URL substitution', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.linkDependencies(['terser']);
  await project.write({
    'main.js': `import W from './worker.js?worker';
      globalThis.result = new Promise((resolve, reject) => {
        const worker = new W();
        worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
        worker.onerror = reject;
        worker.postMessage('ready');
      });`,
    'worker.js': `import { answer } from "it's-cached";
      const image = new URL('/icon.svg#icon', import.meta.url).href;
      self.onmessage = async () => self.postMessage({answer, image, href: import.meta.url, lazy: (await import("it's-cached")).answer});`,
    'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  });
  const result = await project.build({
    build: { minify: 'terser', terserOptions: { format: { quote_style: 1 } } },
    plugins: [
      monkey({
        entry: 'main.js',
        assetPublicPath: 'https://example.test/assets/',
        externalImports: { "it's-cached": { url, resource: true } },
      }),
    ],
  });
  const output = buildOutput(result);
  const entry = output.find(
    (item) => item.type === 'asset' && item.fileName.endsWith('.js'),
  );
  if (entry?.type !== 'asset') throw new Error('Missing Worker entry');
  const code = entry.source.toString();
  expect(code).toContain("from'import:it\\'s-cached'");
  expect(code).toContain("import('import:it\\'s-cached')");
  expect(code).toContain("'asset:icon.svg'+'#icon'");
  await userscript.runBuilt(userScript(result), output, {
    cachedResources: { [url]: 'export const answer = 42;' },
  });
  const { answer, lazy, image, href } = await page.evaluate<{
    answer: number;
    lazy: number;
    image: string;
    href: string;
  }>('result');
  expect(answer).toBe(42);
  expect(lazy).toBe(answer);
  expect(image).toMatch(/^blob:.*#icon$/);
  const source = await page.evaluate(
    async (url) => (await fetch(url)).text(),
    href,
  );
  expect(source).toMatch(/from\s*'blob:[^']+'/);
  expect(diagnostics.errors).toEqual([]);
});

test('Workers reuse the entry URL and substitute assets and cached imports without a hash', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker';
      function run(name) {
        return new Promise((resolve, reject) => {
          const worker = new W({name});
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
          worker.postMessage('first');
        });
      }
      globalThis.result = (async () => {
        const first = await run('one');
        const second = await run('two');
        const source = await (await fetch(first.href)).text();
        return { first, second, source };
      })();`,
    'worker.js': `import { "中文🐒" as answer } from 'other';
      import * as shared from 'cached';
      import image from '/icon.svg?url';
      self.onmessage = async ({data}) => {
        self.postMessage({ data, answer, name: self.name, href: import.meta.url,
          literals: ['import:cached', 'import:cached:0', 'import:cached:10', 'import:lazy', 'import:unknown', 'asset:icon.svg'],
          hash: self.location.hash, image, module: shared.url, count: shared.increment(),
          same: shared === await import('cached'), lazy: (await import('lazy')).url });
      };`,
    'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  });
  const other = 'https://cdn.example.test/other.js';
  const lazy = 'https://cdn.example.test/lazy.js';
  const result = await project.build({
    build: { minify: false },
    plugins: [
      monkey({
        entry: 'main.js',
        assetPublicPath: 'https://example.test/assets/',
        externalImports: {
          cached: { url, resource: true },
          other: { url: other, resource: true },
          lazy: { url: lazy, resource: true },
        },
      }),
    ],
  });
  const entry = buildOutput(result).find(
    (item) => item.type === 'asset' && item.fileName.endsWith('.js'),
  );
  if (entry?.type !== 'asset') throw new Error('Missing Worker entry');
  const code = entry.source.toString();
  expect(code).toContain('中文🐒');
  expect(code).toContain('from "import:other"');
  expect(code).toContain('from "import:cached:1"');
  expect(code).toContain('import("import:cached:1")');
  expect(code).toContain('import("import:lazy:0")');
  expect(code).toContain('"asset:icon.svg:0"');
  expect(code).not.toContain('workerUrls');
  expect(userScript(result).code).not.toMatch(/suffix(?:es)?["']?\s*:/);
  expect(userScript(result).code).toMatch(/@resource\s+import:cached:1\s/);
  expect(code).not.toMatch(/__monkey-worker-import-|virtual:monkey-import:/);
  expect(userScript(result).code).not.toContain('__monkey-worker-import-');
  const manager = await userscript.runBuilt(
    userScript(result),
    buildOutput(result),
    {
      cachedResources: {
        [url]:
          'export const url = import.meta.url; let n = 0; export const increment = () => ++n;',
        [other]: 'const answer = 42; export { answer as "中文🐒" };',
        [lazy]: 'export const url = import.meta.url;',
      },
    },
  );
  type WorkerResult = {
    href: string;
    hash: string;
    image: string;
    module: string;
    lazy: string;
  };
  const { first, second, source } = await page.evaluate<{
    first: WorkerResult;
    second: WorkerResult;
    source: string;
  }>('result');
  expect(first).toMatchObject({
    data: 'first',
    answer: 42,
    literals: [
      'import:cached',
      'import:cached:0',
      'import:cached:10',
      'import:lazy',
      'import:unknown',
      'asset:icon.svg',
    ],
    name: 'one',
    same: true,
    count: 1,
  });
  expect(second).toEqual({ ...first, name: 'two' });
  expect(new URL(first.href).hash).toBe('');
  expect(first.hash).toBe('');
  expect(source).toContain(first.module);
  expect(source).toContain(first.image);
  expect(source).toContain(first.lazy);
  expect(source).not.toMatch(
    /import:cached:1["']|asset:icon\.svg:0|import:lazy:0/,
  );
  const calls = await manager.calls();
  expect(calls).toEqual(
    expect.arrayContaining([
      'import:other',
      'import:cached:1',
      'import:lazy:0',
      'asset:icon.svg:0',
    ]),
  );
  expect(calls.some((name) => /^asset:.*\.js$/.test(name))).toBe(true);
  expect(calls).toHaveLength(5);
  expect(new Set(calls).size).toBe(5);
  expect(diagnostics.errors).toEqual([]);
});

test('only colliding keys are renamed across Workers, metadata and main resource reads', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import A from './a.js?worker';
      import B from './b.js?worker&inline';
      import label from 'label';
      import custom from 'custom';
      import image from './icon.svg?url';
      function run(W) {
        return new Promise((resolve, reject) => {
          const worker = new W();
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
        });
      }
      globalThis.result = Promise.all([run(A), run(B), import('shared').then(m => m.answer), label, custom, image.startsWith('data:image/svg+xml'), 'resource:label']);`,
    'a.js': `import {answer} from 'shared'; self.postMessage([answer, 'import:shared']);`,
    'b.js': `import image from './icon.svg?url'; import { answer } from 'shared';
      self.postMessage([image.startsWith('blob:'), 'asset:icon.svg', 'asset:icon.svg:0', answer, 'import:shared:0']);`,
    'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  });
  const label = 'https://cdn.example.test/label.txt';
  const custom = 'https://cdn.example.test/custom.txt';
  const manual = 'https://cdn.example.test/manual.txt';
  const result = await project.build({
    build: {
      minify: false,
      rolldownOptions: { output: { assetFileNames: '[name][extname]' } },
    },
    worker: {
      rolldownOptions: { output: { assetFileNames: '[name][extname]' } },
    },
    plugins: [
      monkey({
        entry: 'main.js',
        metaFile: true,
        assetPublicPath: 'https://example.test/assets/',
        userscript: { resource: { 'import:shared:1': manual } },
        externalImports: { shared: { url, resource: true } },
        externalResources: {
          label: { url: label, loader: 'raw' },
          custom: { url: custom, loader: 'raw', name: 'explicit' },
        },
      }),
    ],
  });
  const output = buildOutput(result);
  const script = userScript(result);
  const meta = output.find((item) => item.fileName.endsWith('.meta.js'));
  if (meta?.type !== 'asset') throw new Error('Missing metadata');
  const resources = (text: string) =>
    [...text.matchAll(/^\/\/ @resource\s+(\S+)\s+(\S+)/gm)].map(
      ([, name, url]) => [name, url],
    );
  const entries = resources(script.code);
  expect(resources(meta.source.toString())).toEqual(entries);
  expect(entries).toContainEqual(['import:shared:2', url]);
  expect(entries).toContainEqual([
    'asset:icon.svg:1',
    'https://example.test/assets/icon.svg',
  ]);
  expect(entries).toContainEqual(['resource:label', label]);
  expect(entries).toContainEqual(['explicit', custom]);
  expect(entries).toContainEqual(['import:shared:1', manual]);
  expect(entries.some(([name]) => /^asset:.*\.js$/.test(name))).toBe(true);
  expect(entries).toHaveLength(6);
  expect(script.code).not.toMatch(
    /__monkey-resource-name__|suffix(?:es)?["']?\s*:/,
  );
  const manager = await userscript.runBuilt(script, output, {
    cachedResources: {
      [url]: 'export const answer = 42;',
      [label]: 'label value',
      [custom]: 'custom value',
      [manual]: 'manual value',
    },
  });
  expect(await page.evaluate('result')).toEqual([
    [42, 'import:shared'],
    [true, 'asset:icon.svg', 'asset:icon.svg:0', 42, 'import:shared:0'],
    42,
    'label value',
    'custom value',
    true,
    'resource:label',
  ]);
  const reads = await manager.calls();
  expect(reads.filter((name) => name === 'import:shared:2')).toHaveLength(2);
  expect(reads.filter((name) => name === 'asset:icon.svg:1')).toHaveLength(2);
  expect(reads).toContain('resource:label');
  expect(reads).toContain('explicit');
  expect(diagnostics.errors).toEqual([]);
});

for (const lazyMain of [false, true])
  for (const minify of [false, true, 'terser'] as const) {
    test(`static and dynamic imports in Workers share the runtime: lazyMain=${lazyMain}, minify=${minify}`, async ({
      project,
      page,
      userscript,
      diagnostics,
    }) => {
      if (minify === 'terser') await project.linkDependencies(['terser']);
      const main = `import Direct from './direct.js?worker';
      import Split from './split.js?worker';
      const createWorker = 7;
      globalThis.result = Promise.all([Direct, Split].map(W => new Promise((resolve, reject) => {
        const worker = new W();
        worker.onmessage = ({data}) => { worker.terminate(); resolve([data, createWorker]); };
        worker.onerror = reject;
        worker.postMessage('early message');
      })));`;
      await project.write({
        'main.js': lazyMain
          ? `globalThis.load = () => import('./main-workers.js');`
          : main,
        'main-workers.js': main,
        'direct.js': `import { answer } from 'cached'; await Promise.resolve();
        self.onmessage = ({data}) => self.postMessage([answer, data]);`,
        'split.js': `self.onmessage = async ({data}) => self.postMessage([(await import('./lazy.js')).answer, data]);`,
        'lazy.js': 'export const answer = 43;',
      });
      const result = await project.build({
        build: { minify },
        plugins: [
          monkey({
            entry: 'main.js',
            assetPublicPath: 'https://example.test/assets/',
            externalImports: { cached: { url, resource: true } },
          }),
        ],
      });
      const script = userScript(result);
      expect(script.code).not.toContain('createModuleRegistry');
      await userscript.runBuilt(script, buildOutput(result), {
        cachedResources: {
          [url]: 'export const answer = await Promise.resolve(42);',
        },
      });
      if (lazyMain) await page.evaluate('load()');
      expect(await page.evaluate('result')).toEqual([
        [[42, 'early message'], 7],
        [[43, 'early message'], 7],
      ]);
      expect(diagnostics.errors).toEqual([]);
    });
  }

test('native cached Worker initialization failures reach the error handler', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker&inline';
      const worker = new W();
      globalThis.result = new Promise(resolve => {
        worker.onerror = event => { event.preventDefault(); resolve(event.message); };
      });
      worker.postMessage('early message');`,
    'worker.js': `import { answer } from 'cached'; self.onmessage = () => self.postMessage(answer);`,
  });
  const script = await project.buildScript({
    externalImports: { cached: { url, resource: true } },
  });
  expect(script.code).not.toContain('createModuleRegistry');
  await userscript.runBuilt(script, [script], {
    cachedResources: {
      [url]: `export const answer = 42; throw new Error('direct entry failed');`,
    },
  });
  expect(await page.evaluate('result')).toContain('direct entry failed');
  expect(diagnostics.errors).toEqual([]);
});
