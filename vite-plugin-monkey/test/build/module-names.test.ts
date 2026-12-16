import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from '../support/fixture.ts';

test('dynamic resource imports avoid escaped parameters and reuse bindings', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.read = async (\\u0064ataFile, dataFile1) => {
      const a = await import('data-file');
      const b = await import('data-file');
      const c = await import('class');
      return [a === b, a.default, c.default, \\u0064ataFile, dataFile1];
    };`,
  });
  const script = await project.buildScript({
    externalResources: {
      'data-file': { loader: 'raw', url: 'https://example.test/data' },
      class: { loader: 'raw', url: 'https://example.test/class' },
    },
  });
  const context = vm.createContext({
    GM_getResourceText: (name: string) => name,
  });
  vm.runInContext(script.code, context);
  assert.deepEqual(Array.from(await context.read(1, 2)), [
    true,
    'resource:data-file',
    'resource:class',
    1,
    2,
  ]);
});

test('CSS injection leaves escaped global references unshadowed', async ({
  project,
}) => {
  await project.write({
    'main.js': "import './style.css';",
    'style.css': '.panel { color: red }',
  });
  const script = await project.buildScript({
    cssInject:
      'css => globalThis.result = [\\u0076alue, \\u0069d, \\u006coaded, css]',
  });
  const context = vm.createContext({ value: 1, id: 2, loaded: 3 });
  vm.runInContext(script.code, context);
  assert.deepEqual(Array.from(context.result).slice(0, 3), [1, 2, 3]);
  assert.match(context.result[3], /\.panel/);
});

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
  const context = vm.createContext({
    window: {},
    Library: { value: 2 },
    GM_getValue: () => 40,
  });
  vm.runInContext(script.code, context);
  assert.equal(await context.read(), 42);
});

test('CSS, Worker and native global aliases work inside lazy modules', async ({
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

test.for([false, true, 'terser'] as const)(
  'generated names preserve user declarations and global reads: minify=%s',
  async (minify, { project }) => {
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
