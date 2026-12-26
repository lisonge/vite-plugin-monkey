import { withRemoteModules, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';
import monkey from '../../../src/node/index.ts';

const test = withRemoteModules((path) =>
  path === '/dependency.js'
    ? `export let count = 0; export const increment = () => ++count; export const answer = await Promise.resolve(42);`
    : path === '/failure.js'
      ? `throw new Error('remote evaluation failed');`
      : path === '/effect.js'
        ? `globalThis.effects = (globalThis.effects ?? 0) + 1;`
        : `export { count, increment, answer } from './dependency.js'; export default 7; export function receiver() { return this; } export const url = import.meta.url;`,
);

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
            'remote-module': {
              url: remote.origin + '/module.js',
              resource: false,
            },
            'remote-effect': {
              url: remote.origin + '/effect.js',
              resource: false,
            },
          },
        },
        { build: { minify } },
      );
      await userscript.runBuilt(script, [script]);
      if (lazy) {
        await expect.poll(() => page.evaluate('typeof load')).toBe('function');
        expect(remote.requests).toContain('/module.js');
        expect(await page.evaluate('typeof check')).toBe('undefined');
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

test('remote named, namespace and star re-exports stay live after hoisting', async ({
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
    externalImports: {
      'remote-module': { url: remote.origin + '/module.js', resource: false },
    },
  });
  await userscript.runBuilt(script, [script]);
  await expect.poll(() => page.evaluate('typeof load')).toBe('function');
  expect(remote.requests).toContain('/module.js');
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

test('failed hoisted static dependencies prevent entry execution', async ({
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
    externalImports: {
      failure: { url: remote.origin + '/failure.js', resource: false },
    },
  });
  await userscript.runBuilt(script, [script]);
  await expect
    .poll(() => diagnostics.errors.join('\n'))
    .toContain('remote evaluation failed');
  expect(await page.evaluate('typeof globalThis.load')).toBe('undefined');
  expect(await page.evaluate('globalThis.executed')).toBeUndefined();
  expect(remote.requests.filter((url) => url === '/failure.js')).toHaveLength(
    1,
  );
});

for (const dynamicLocal of [false, true])
  for (const minify of [false, true]) {
    test(`native external imports stay lazy, cache namespaces and retain failures: dynamicLocal=${dynamicLocal}, minify=${minify}`, async ({
      project,
      page,
      remote,
      userscript,
      diagnostics,
    }) => {
      const load = `() => import('remote-module')`;
      await project.write({
        'main.js': `import { value } from 'fixture-global'; globalThis.value = value;
          globalThis.load = ${dynamicLocal ? "() => import('./lazy.js').then(m => m.load())" : load};
          globalThis.failure = () => import('failure').catch(error => error.message);`,
        'lazy.js': `export const load = ${load};`,
      });
      const script = await project.buildScript(
        {
          externalGlobals: {
            'fixture-global': { name: 'Fixture', url: [] },
          },
          externalImports: {
            'remote-module': {
              url: remote.origin + '/module.js',
              resource: false,
            },
            failure: { url: remote.origin + '/failure.js', resource: false },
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

test('the default loads a native module at runtime and waits for top-level await', async ({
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
  expect(remote.requests).toEqual([]);
  expect(script.code).not.toMatch(/@resource|GM_getResourceText/);
  await userscript.runBuilt(script, [script]);
  await expect.poll(() => page.evaluate('globalThis.answer')).toBe(42);
  expect(diagnostics.errors).toEqual([]);
});

for (const resource of [false, true, 'auto'] as const) {
  test(`shared imports use the main global and Worker ESM: resource=${resource}`, async ({
    project,
    page,
    remote,
    userscript,
    diagnostics,
  }) => {
    await project.write({
      'shared.js': `import { answer } from 'shared-lib';
        export const read = async () => [answer, (await import('shared-lib')).answer];`,
      'main.js': `import { read } from './shared.js';
        import W from './worker.js?worker&inline';
        const worker = new W();
        globalThis.result = Promise.all([read(), new Promise((resolve, reject) => {
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
        })]);`,
      'worker.js': `import { read } from './shared.js'; self.postMessage(await read());`,
    });
    const url = remote.origin + '/dependency.js';
    const script = await project.buildScript({
      externalGlobals: {
        'shared-lib': {
          name: 'SharedLib',
          url: 'https://example.test/global.js',
        },
      },
      externalImports: { 'shared-lib': { url, resource } },
    });
    expect(remote.requests.splice(0)).toEqual(
      resource === 'auto' ? ['/dependency.js'] : [],
    );
    expect(script.code).toMatch(
      /@require\s+https:\/\/example\.test\/global\.js/,
    );
    await page.evaluate(() =>
      Reflect.set(globalThis, 'SharedLib', { answer: 7 }),
    );
    await userscript.runBuilt(script, [script], {
      cachedResources: resource ? { [url]: 'export const answer = 42;' } : {},
    });
    expect(await page.evaluate('globalThis.result')).toEqual([
      [7, 7],
      [42, 42],
    ]);
    expect(remote.requests).toEqual(resource ? [] : ['/dependency.js']);
    expect(diagnostics.errors).toEqual([]);
  });
}

test('auto inspects each retained URL once across main and Worker and preserves relative re-exports', async ({
  project,
  page,
  remote,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import WorkerModule from './worker.js?worker';
      import { answer } from 'standalone';
      const worker = new WorkerModule();
      globalThis.result = Promise.all([answer, import('dependent').then(m => m.default),
        new Promise((resolve, reject) => {
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = reject;
        })]);`,
    'worker.js': `import { answer } from 'dependent';
      self.postMessage([answer, (await import('standalone')).answer]);`,
  });
  const url = remote.origin + '/dependency.js';
  const script = await project.buildScript({
    externalImports: {
      standalone: { url, resource: 'auto' },
      dependent: { url: remote.origin + '/module.js', resource: 'auto' },
    },
  });
  expect(remote.requests.splice(0).sort()).toEqual([
    '/dependency.js',
    '/module.js',
  ]);
  expect(script.code).toMatch(/@resource\s+import:standalone\s+/);
  expect(script.code).not.toMatch(/import:dependent|virtual:monkey-import:/);
  await userscript.runBuilt(script, [script], {
    cachedResources: { [url]: 'export const answer = 9;' },
  });
  await expect
    .poll(() => page.evaluate('globalThis.result'))
    .toEqual([9, 7, [42, 9]]);
  expect(diagnostics.errors).toEqual([]);
});

for (const callback of [true, false]) {
  test(`auto caching falls back to native main and Worker imports without grants: callback=${callback}`, async ({
    project,
    page,
    remote,
    userscript,
    diagnostics,
  }) => {
    await project.write({
      'main.js': `import { answer } from 'shared';
        import W from './worker.js?worker&inline';
        const worker = new W();
        worker.onmessage = ({ data }) => { globalThis.result = [answer, data]; worker.terminate(); };`,
      'worker.js': "self.postMessage((await import('shared')).answer);",
    });
    const script = await project.buildScript({
      userscript: { grant: callback ? () => 'none' : 'none' },
      externalImports: {
        shared: { url: remote.origin + '/dependency.js', resource: 'auto' },
      },
    });
    expect(remote.requests.splice(0)).toEqual(
      callback ? ['/dependency.js'] : [],
    );
    expect(script.code).toMatch(/@grant\s+none/);
    expect(script.code).not.toMatch(
      /@resource|GM_getResourceText|virtual:monkey-import:/,
    );
    await userscript.runBuilt(script, [script]);
    await expect
      .poll(() => page.evaluate('globalThis.result'))
      .toEqual([42, 42]);
    expect(diagnostics.errors).toEqual([]);
  });
}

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
