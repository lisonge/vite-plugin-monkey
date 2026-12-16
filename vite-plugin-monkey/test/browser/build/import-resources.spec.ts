import monkey from '../../../src/node/index.ts';
import fs from 'node:fs/promises';
import { test, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

const url = 'https://cdn.example.test/standalone.js';
const source = `export let count = 0;
  export const increment = () => ++count;
  export const answer = await Promise.resolve(42);
  export default '中文 ESM';
  export const moduleUrl = import.meta.url;`;
const cachedResources = { [url]: source };

test('shared helpers keep a single entry scope and independent main and Worker caches', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import first from 'first';
      import second from 'second';
      import W from './worker.js?worker&inline';
      import * as cached from 'cached';
      cached.increment();
      globalThis.check = async (_rt) => {
        const again = await import('cached');
        const worker = new W();
        const result = await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => resolve(data);
          worker.onerror = reject;
        });
        worker.terminate();
        return [first, second, _rt, again === cached, cached.count, result];
      };`,
    'worker.js': `import { count, answer } from 'cached'; self.postMessage([count, answer]);`,
  });
  const result = await project.build({
    build: { minify: false },
    plugins: [
      monkey({
        entry: 'main.js',
        nativeGlobals: { names: ['URL', 'Blob'] },
        externalGlobals: {
          first: { name: 'blobUrl', url: 'https://example.test/first.js' },
          second: { name: 'namespace', url: 'https://example.test/second.js' },
        },
        externalImports: { cached: { url, resource: true } },
      }),
    ],
  });
  const script = userScript(result);
  expect(script.code.match(/URL\.createObjectURL\(/g)).toHaveLength(1);
  expect(script.code).not.toMatch(/Reflect\.ownKeys|return \(async function/);
  expect(script.code).toMatch(/const blobUrl1 = /);
  expect(script.code).toMatch(/\(async function\(_rt1, first\d*, second\d*\)/);
  expect(script.code).toContain('_rt1.worker(');
  expect(script.code).toContain('_rt1.import(');
  expect(script.code).toMatch(
    /worker: \(\{ id, code, dependencies = \[\] \}, options\) =>/,
  );
  expect(script.code).toMatch(
    /import: \(name\) => imports\[name\] \?\?= Promise\.resolve\(\)/,
  );
  expect(script.code).not.toMatch(/\.globals\b|\.native\b|iframe|new Map\(/);
  expect(script.code).toMatch(/_rt1\.default\(first\d*\)/);
  await page.evaluate(() => {
    Object.assign(globalThis, { blobUrl: 'first', namespace: 'second' });
  });
  const manager = await userscript.runBuilt(script, buildOutput(result), {
    cachedResources,
  });
  await expect.poll(() => page.evaluate('typeof check')).toBe('function');
  for (let i = 0; i < 2; i++)
    expect(await page.evaluate("check('user')")).toEqual([
      'first',
      'second',
      'user',
      true,
      1,
      [0, 42],
    ]);
  expect(await manager.calls()).toEqual(['import:cached', 'import:cached']);
  expect(diagnostics.errors).toEqual([]);
});

test('resource import names retain scoped subpaths and distinguish aliases of one URL', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import * as first from '@scope/pkg/entry';
      globalThis.check = async () => {
        const again = await import('@scope/pkg/entry');
        const alias = await import('alias');
        first.increment();
        return { same: first === again, distinct: first !== alias, count: again.count, aliasCount: alias.count };
      };`,
  });
  const script = await project.buildScript({
    externalImports: {
      '@scope/pkg/entry': { url, resource: true },
      alias: { url, resource: true },
    },
  });
  expect(
    [...script.code.matchAll(/^\/\/ @resource\s+(\S+)\s+(\S+)/gm)]
      .map(([, name, url]) => [name, url])
      .sort(),
  ).toEqual([
    ['import:@scope/pkg/entry', url],
    ['import:alias', url],
  ]);
  const manager = await userscript.runBuilt(script, [script], {
    cachedResources,
  });
  await expect.poll(() => page.evaluate('typeof check')).toBe('function');
  expect(await page.evaluate('check()')).toEqual({
    same: true,
    distinct: true,
    count: 1,
    aliasCount: 0,
  });
  expect(await manager.calls()).toEqual([
    'import:@scope/pkg/entry',
    'import:alias',
  ]);
  expect(diagnostics.errors).toEqual([]);
});

test('Vue browser ESM mounts from a cached resource', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  const vue = await fs.readFile(
    new URL(import.meta.resolve('vue/dist/vue.esm-browser.prod.js')),
    'utf8',
  );
  await project.write({
    'main.js': `import { createApp, h, ref } from 'vue';
    createApp({ setup() { const value = ref(0); return () => h('button', { id: 'cached-vue', onClick: () => value.value++ }, 'count: ' + value.value); } }).mount(document.body);`,
  });
  const script = await project.buildScript({
    externalImports: { vue: { url, resource: true } },
  });
  await userscript.runBuilt(script, [script], {
    cachedResources: { [url]: vue },
  });
  const button = page.locator('#cached-vue');
  await expect(button).toHaveText('count: 0');
  await button.click();
  await expect(button).toHaveText('count: 1');
  expect(diagnostics.errors).toEqual([]);
});

for (const mode of ['dynamic', 'static', 'lazy-static'] as const)
  for (const minify of [false, true, 'terser'] as const) {
    test(`resource ESM shares a namespace and loads without CDN requests: ${mode}, minify=${minify}`, async ({
      project,
      page,
      userscript,
      diagnostics,
    }) => {
      if (minify === 'terser') await project.linkDependencies(['terser']);
      const consumer = `import label, { count, increment, answer, moduleUrl } from 'cached';
        import * as ns from 'cached';
        globalThis.check = async () => { increment(); return {
          count, answer, label, blob: moduleUrl.startsWith('blob:'), same: ns === await import('cached')
        }; };`;
      await project.write({
        'main.js':
          mode === 'static'
            ? consumer
            : mode === 'lazy-static'
              ? `globalThis.load = () => import('./consumer.js');`
              : `globalThis.load = () => import('cached');`,
        'consumer.js': consumer,
      });
      const script = await project.buildScript(
        {
          externalImports: {
            cached: { url, resource: true },

            unused: {
              url: 'https://cdn.example.test/unused.js',
              resource: true,
            },
          },
        },
        { build: { minify } },
      );
      expect(script.code.match(/^\/\/ @resource\s/gm)).toHaveLength(1);
      expect(script.code).not.toContain('virtual:monkey-import:');
      if (!minify)
        expect(script.code).toMatch(/\n\((?:async )?function\(_rt\)/);
      expect(script.code).toMatch(/@grant\s+GM_getResourceText/);
      const manager = await userscript.runBuilt(script, [script], {
        cachedResources,
      });
      if (mode === 'lazy-static') {
        await expect.poll(() => page.evaluate('typeof load')).toBe('function');
        expect(await manager.calls()).toEqual(['import:cached']);
        await page.evaluate('load()');
      }
      if (mode === 'dynamic') {
        expect(await manager.calls()).toEqual([]);
        expect(
          await page.evaluate(
            `(async () => {const [a,b] = await Promise.all([load(), load()]); a.increment(); return {same:a===b,count:b.count,answer:b.answer,label:b.default};})()`,
          ),
        ).toEqual({ same: true, count: 1, answer: 42, label: '中文 ESM' });
      } else {
        await expect.poll(() => page.evaluate('typeof check')).toBe('function');
        expect(await page.evaluate('check()')).toEqual({
          same: true,
          count: 1,
          answer: 42,
          label: '中文 ESM',
          blob: true,
        });
      }
      expect(await manager.calls()).toHaveLength(1);
      expect(
        diagnostics.requests.filter((request) =>
          request.startsWith('https://cdn.example.test/'),
        ),
      ).toEqual([]);
      expect(diagnostics.errors).toEqual([]);
    });
  }

for (const missingResource of [false, true]) {
  test(`resource import failures remain rejected and cached: missing=${missingResource}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    await project.write({
      'main.js': `globalThis.load = () => import('cached').catch(e => e.message);`,
    });
    const script = await project.buildScript({
      externalImports: { cached: { url, resource: true } },
    });
    const manager = await userscript.runBuilt(script, [script], {
      missingResource,
      cachedResources: { [url]: `throw new Error('broken resource');` },
    });
    const first = await page.evaluate('load()');
    expect(first).toMatch(
      missingResource ? /Missing fixture resource/ : /broken resource/,
    );
    expect(await page.evaluate('load()')).toBe(first);
    expect(await manager.calls()).toHaveLength(1);
    expect(diagnostics.errors).toEqual([]);
  });
}

for (const query of ['?worker', '?worker&inline'])
  for (const publicAssets of [false, true])
    for (const minify of [false, true, 'terser'] as const) {
      test(`Worker resource ESM shares a native URL for static and dynamic imports: ${query}, assets=${publicAssets}, minify=${minify}`, async ({
        project,
        page,
        userscript,
        diagnostics,
      }) => {
        if (minify === 'terser') await project.linkDependencies(['terser']);
        await project.write({
          'main.js': `import W from './worker.js${query}'; const worker = new W();
          globalThis.result = new Promise((resolve,reject) => {worker.onmessage = ({data}) => {worker.terminate();resolve(data)};worker.onerror=reject}); worker.postMessage('load');`,
          'worker.js': `import * as ns from 'cached';
          const assetUrl = 7, importResource = 8, cached = 9;
          self.onmessage = async () => { const dynamic = await import('cached'); ns.increment(); self.postMessage({ same:ns===dynamic, count:dynamic.count, answer:ns.answer, names:[assetUrl,importResource,cached] }); };`,
        });
        const result = await project.build({
          build: { minify },
          plugins: [
            monkey({
              entry: 'main.js',
              externalImports: { cached: { url, resource: true } },
              assetPublicPath: publicAssets
                ? 'https://example.test/assets/'
                : undefined,
            }),
          ],
        });
        const script = userScript(result);
        expect(script.code).not.toContain('createModuleRegistry');
        for (const item of buildOutput(result)) {
          const code = item.type === 'chunk' ? item.code : String(item.source);
          expect(code).not.toContain('virtual:monkey-import:');
        }
        expect(script.code).toMatch(/@grant\s+GM_getResourceText/);
        expect(script.code).not.toMatch(/MessageChannel|GM_getResourceURL/);
        const manager = await userscript.runBuilt(script, buildOutput(result), {
          cachedResources,
        });
        expect(await page.evaluate('result')).toEqual({
          same: true,
          count: 1,
          answer: 42,
          names: [7, 8, 9],
        });
        expect(
          (await manager.calls()).filter((name) => name === 'import:cached'),
        ).toHaveLength(1);
        expect(
          diagnostics.requests.filter((request) =>
            request.startsWith('https://cdn.example.test/'),
          ),
        ).toEqual([]);
        expect(diagnostics.errors).toEqual([]);
      });
    }
