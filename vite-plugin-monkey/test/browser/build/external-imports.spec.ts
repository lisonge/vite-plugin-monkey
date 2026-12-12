import http from 'node:http';
import { test as base, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';
import monkey from '../../../src/node/index.ts';

const test = base.extend<{ remote: { origin: string; requests: string[] } }>({
  remote: async ({ disposables }, use) => {
    const requests: string[] = [];
    const server = http.createServer((req, res) => {
      requests.push(req.url!);
      res.writeHead(200, {
        'Content-Type': 'text/javascript',
        'Access-Control-Allow-Origin': '*',
      });
      const source =
        req.url === '/dependency.js'
          ? `export let count = 0; export const increment = () => ++count; export const answer = await Promise.resolve(42);`
          : req.url === '/failure.js'
            ? `throw new Error('remote evaluation failed');`
            : req.url === '/effect.js'
              ? `globalThis.effects = (globalThis.effects ?? 0) + 1;`
              : `export { count, increment, answer } from './dependency.js'; export default 7; export function receiver() { return this; } export const url = import.meta.url;`;
      res.end(source);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    disposables.defer(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeAllConnections();
        }),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing server address');
    await use({ origin: 'http://127.0.0.1:' + address.port, requests });
  },
});

for (const lazy of [false, true])
  for (const minify of [false, true, 'terser'] as const) {
    test(`static native imports retain bindings, namespace identity and call receivers: lazy=${lazy}, minify=${minify}`, async ({
      project,
      page,
      remote,
      userscript,
      diagnostics,
    }) => {
      if (minify === 'terser') await project.linkDependencies(['terser']);
      const consumer = `import value, { count, increment, receiver } from 'remote-module';
        import * as ns from 'remote-module'; import 'remote-effect';
        globalThis.check = async () => { increment(); return {
          count, value, same: ns === await import('remote-module'), unbound: receiver() === undefined,
          effects: globalThis.effects, shorthand: { count }.count
        }; };`;
      await project.write({
        'main.js': lazy
          ? `globalThis.load = () => import('./consumer.js');`
          : consumer,
        'consumer.js': consumer,
      });
      const script = await project.buildScript(
        {
          externalImports: {
            'remote-module': { url: remote.origin + '/module.js' },
            'remote-effect': { url: remote.origin + '/effect.js' },
          },
        },
        { build: { minify } },
      );
      await userscript.runBuilt(script, [script]);
      if (lazy) {
        expect(remote.requests).toEqual([]);
        await page.evaluate('Promise.all([load(), load()])');
      }
      await expect
        .poll(() => page.evaluate('typeof globalThis.check'))
        .toBe('function');
      expect(await page.evaluate('check()')).toEqual({
        count: 1,
        value: 7,
        same: true,
        unbound: true,
        effects: 1,
        shorthand: 1,
      });
      expect(await page.evaluate('check().then(value => value.count)')).toBe(2);
      expect(
        remote.requests.filter((url) => url === '/module.js'),
      ).toHaveLength(1);
      expect(diagnostics.errors).toEqual([]);
    });
  }

test('remote named, namespace and star re-exports stay lazy and live', async ({
  project,
  page,
  remote,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('./facade.js');`,
    'facade.js': `export { default as value, count as renamed } from 'remote-module';
      export * as ns from 'remote-module'; export * from 'remote-module'; export const local = 9;`,
  });
  const script = await project.buildScript({
    externalImports: { 'remote-module': { url: remote.origin + '/module.js' } },
  });
  await userscript.runBuilt(script, [script]);
  expect(remote.requests).toEqual([]);
  expect(
    await page.evaluate(`(async () => { const m = await load(); m.increment(); return {
    count: m.count, renamed: m.renamed, namespace: m.ns.count, value: m.value, local: m.local,
    defaultExport: 'default' in m,
  }; })()`),
  ).toEqual({
    count: 1,
    renamed: 1,
    namespace: 1,
    value: 7,
    local: 9,
    defaultExport: false,
  });
  expect(diagnostics.errors).toEqual([]);
});

test('failed static remote dependencies reject lazy imports before their body runs', async ({
  project,
  page,
  remote,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('./consumer.js').catch(error => error.message);`,
    'consumer.js': `import 'failure'; globalThis.executed = true;`,
  });
  const script = await project.buildScript({
    externalImports: { failure: { url: remote.origin + '/failure.js' } },
  });
  await userscript.runBuilt(script, [script]);
  expect(remote.requests).toEqual([]);
  expect(await page.evaluate('load()')).toBe('remote evaluation failed');
  expect(await page.evaluate('load()')).toBe('remote evaluation failed');
  expect(await page.evaluate('globalThis.executed')).toBeUndefined();
  expect(remote.requests.filter((url) => url === '/failure.js')).toHaveLength(
    1,
  );
  expect(diagnostics.errors).toEqual([]);
});

for (const split of [false, true])
  for (const minify of [false, true]) {
    test(`native external imports stay lazy, cache namespaces and retain failures: split=${split}, minify=${minify}`, async ({
      project,
      page,
      remote,
      userscript,
      diagnostics,
    }) => {
      const load = `() => import('remote-module')`;
      await project.write({
        'main.js': `import { value } from 'fixture-global'; globalThis.value = value;
          globalThis.load = ${split ? "() => import('./lazy.js').then(m => m.load())" : load};
          globalThis.failure = () => import('failure').catch(error => error.message);`,
        'lazy.js': `export const load = ${load};`,
      });
      const script = await project.buildScript(
        {
          externalGlobals: {
            'fixture-global': { global: 'Fixture', url: [] },
          },
          externalImports: {
            'remote-module': { url: remote.origin + '/module.js' },
            failure: { url: remote.origin + '/failure.js' },
          },
        },
        { build: { minify } },
      );
      await page.evaluate(() =>
        Reflect.set(globalThis, 'Fixture', { value: 7 }),
      );
      await userscript.runBuilt(script, [script]);
      expect(await page.evaluate('globalThis.value')).toBe(7);
      expect(remote.requests).toEqual([]);
      expect(
        await page.evaluate(`(async () => {
        const [first, second] = await Promise.all([load(), load()]);
        first.increment();
        return { same: first === second, count: second.count, answer: second.answer, url: second.url };
      })()`),
      ).toEqual({
        same: true,
        count: 1,
        answer: 42,
        url: remote.origin + '/module.js',
      });
      expect(await page.evaluate('failure()')).toBe('remote evaluation failed');
      expect(await page.evaluate('failure()')).toBe('remote evaluation failed');
      expect(
        remote.requests.filter((url) => url === '/module.js'),
      ).toHaveLength(1);
      expect(
        remote.requests.filter((url) => url === '/dependency.js'),
      ).toHaveLength(1);
      expect(
        remote.requests.filter((url) => url === '/failure.js'),
      ).toHaveLength(1);
      expect(diagnostics.errors).toEqual([]);
    });
  }

test('top-level await waits for a mapped native module', async ({
  project,
  page,
  remote,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `const { answer } = await import('remote-module'); globalThis.answer = answer;`,
  });
  const script = await project.buildScript({
    externalImports: { 'remote-module': { url: remote.origin + '/module.js' } },
  });
  await userscript.runBuilt(script, [script]);
  await expect.poll(() => page.evaluate('globalThis.answer')).toBe(42);
  expect(diagnostics.errors).toEqual([]);
});

for (const query of ['?worker', '?worker&inline'])
  for (const resource of [false, true])
    for (const staticImport of [false, true]) {
      test(`Workers load mapped native modules: ${query}, resource=${resource}, static=${staticImport}`, async ({
        project,
        page,
        remote,
        userscript,
        diagnostics,
      }) => {
        await project.write({
          'main.js': `import W from './worker.js${query}';
          const worker = new W(); globalThis.result = new Promise((resolve, reject) => {
            worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
            worker.onerror = reject;
          }); worker.postMessage('load');`,
          'worker.js': staticImport
            ? `import { answer } from 'remote-module'; self.onmessage = () => self.postMessage(answer);`
            : `self.onmessage = async () => { try {
          const { answer } = await import('remote-module'); self.postMessage(answer);
        } catch (error) { self.postMessage(error.message); } };`,
        });
        const result = await project.build({
          plugins: [
            monkey({
              entry: 'main.js',
              externalImports: {
                'remote-module': { url: remote.origin + '/module.js' },
              },
              assetPublicPath: resource
                ? 'https://example.test/assets/'
                : undefined,
            }),
          ],
        });
        await userscript.runBuilt(userScript(result), buildOutput(result));
        expect(await page.evaluate('globalThis.result')).toBe(42);
        expect(diagnostics.errors).toEqual([]);
      });
    }
