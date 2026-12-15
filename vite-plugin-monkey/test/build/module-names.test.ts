import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from '../support/fixture.ts';

test('dynamic client imports keep a user-supplied virtual:client binding distinct', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { value } from 'virtual:client';
      globalThis.read = async () => value + (await import('$')).GM_getValue('seed');`,
  });
  const script = await project.buildScript({
    externalGlobals: {
      'virtual:client': {
        name: 'Library',
        url: 'https://example.test/lib.js',
      },
    },
  });
  assert.match(script.code, /\.set\("virtual:client",/);
  assert.match(script.code, /register\d*\("virtual:client1",/);
  const context = vm.createContext({
    Library: { value: 2 },
    GM_getValue: () => 40,
  });
  vm.runInContext(script.code, context);
  assert.equal(await context.read(), 42);
});

test('CSS, Worker and native global aliases work alongside ordinary chunks', async ({
  project,
}) => {
  await project.write({
    'main.js': `import styles from './panel.module.css';
      globalThis.panel = styles.panel;
      globalThis.openPanel = () => import('./panel.js');`,
    'panel.module.css': '.panel { color: red }',
    'panel.js': `import W from './task.js?worker';
      export const start = () => new W();
      export const request = XMLHttpRequest;`,
    'task.js': 'self.onmessage = () => self.postMessage(42);',
  });
  const script = await project.buildScript({
    nativeGlobals: { names: ['XMLHttpRequest'] },
  });
  assert.match(script.code, /"virtual:css-entry"/);
  assert.match(script.code, /"virtual:css"/);
  assert.match(script.code, /"virtual:workers"/);
  assert.match(script.code, /"virtual:native-globals"/);
  assert.doesNotMatch(script.code, /virtual:monkey-|virtual_monkey_/);
  const styles: string[] = [];
  const context = vm.createContext({
    GM_addStyle: (css: string) => styles.push(css),
    XMLHttpRequest: class {},
  });
  vm.runInContext(script.code, context);
  assert.ok(styles.some((css) => css.includes(context.panel)));
  const panel = await context.openPanel();
  assert.equal(panel.request, context.XMLHttpRequest);
  assert.equal(typeof panel.start, 'function');
});

test.for(
  [false, true].flatMap((split) =>
    ([false, true, 'terser'] as const).map((minify) => ({ split, minify })),
  ),
)(
  'generated names preserve user declarations and global reads: %j',
  async ({ split, minify }, { project }) => {
    if (minify === 'terser') await project.linkDependencies(['terser']);
    await project.write({
      'main.js': `import { value } from './value.js'; import { answer } from 'lib';
        const __vite_ssr_import_0__ = 7;
        const lib0 = 8;
        globalThis.result = [value, answer, __vite_ssr_import_0__,
          typeof register, typeof registry, typeof __vite_ssr_import__,
          typeof __vite_ssr_exports__, typeof __vite_ssr_exportName__,
          lib0, typeof facade, typeof link, typeof load, typeof exportAll,
          typeof exportName, typeof provenance, typeof defaultExport];
        globalThis.read = () => [register, registry, registerHook, moduleStore];`,
      'value.js': `export const value = 42;`,
    });
    const script = await project.buildScript(
      {
        externalGlobals: {
          lib: {
            name: 'moduleStore.library',
            url: ['https://example.test/library.js'],
          },
        },
      },
      {
        build: {
          minify,
          rolldownOptions: { output: split ? { preserveModules: true } : {} },
        },
      },
    );
    const registry = { library: { answer: 43 } };
    const context = vm.createContext({
      register: 'global register',
      registry,
      registerHook: 'global registerHook',
      moduleStore: registry,
    });
    vm.runInContext(script.code, context);
    assert.deepEqual(Array.from(context.result), [
      42,
      43,
      7,
      'string',
      'object',
      'undefined',
      'undefined',
      'undefined',
      8,
      ...Array(7).fill('undefined'),
    ]);
    assert.deepEqual(Array.from(context.read()), [
      'global register',
      registry,
      'global registerHook',
      registry,
    ]);
  },
);
