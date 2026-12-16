import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parseSync } from 'vite';
import { test } from 'vitest';
import { createNameAllocator } from '../../src/node/ast/names.ts';
import { createInjector } from '../../src/node/modules/injector.ts';
import { wrapChunk } from '../../src/node/modules/wrap.ts';
import {
  analyzeModule,
  transformModule,
} from '../../src/node/modules/transform.ts';
import { resourceImportId } from '../../src/node/dependencies/import-resource-id.ts';

test('injected and allocated names share exact identifiers and decimal suffixes', () => {
  const ast = parseSync(
    'main.js',
    `
    const createWorkerOptions = 'createWorker';
    // createWorker1
    function run(\\u0063reateWorker2) { return createWorker3; }
  `,
  ).program;
  const names = createNameAllocator(ast);
  const injector = createInjector(names);
  assert.equal(injector.use('workers', 'createWorker'), 'createWorker');
  assert.equal(injector.use('workers', 'createWorker'), 'createWorker');
  assert.equal(names.allocate('createWorker'), 'createWorker1');
  for (let i = 4; i <= 10; i++)
    assert.equal(names.allocate('createWorker'), 'createWorker' + i);
  assert.equal(injector.use('other', 'createWorker'), 'createWorker11');
  assert.equal(names.allocate('class'), 'class1');
});

test('default imports keep global expressions outside the entry scope', async () => {
  const code = await wrapChunk(
    "import a from 'a'; import b from 'b'; globalThis.result = [a, b, 'namespace1'];",
    '',
    { a: '\\u006eamespace.a', b: 'namespace1Helper.b' },
  );
  assert.doesNotMatch(code, /Reflect\.ownKeys|const namespace1 = /);
  const context = vm.createContext({
    namespace: { a: 1 },
    namespace1Helper: { b: 2 },
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [1, 2, 'namespace1']);
});

test('resource import bindings use the import name and avoid user bindings', async () => {
  for (const [name, expected] of [
    ['vue', 'vue1'],
    ['@vue/runtime-dom', 'vue_runtime_dom1'],
  ]) {
    const id = resourceImportId(
      name,
      'https://cdn.example.test/long/path/module.js',
    );
    const result = await transformModule(
      analyzeModule(
        `import { ref } from ${JSON.stringify(id)};
       const vue = 1, vue_runtime_dom = 2;
       globalThis.result = [ref(0), vue, vue_runtime_dom];`,
      ),
    );
    assert.equal(result.imports[0].name, expected);
    assert.ok(result.code.toString().includes(`${expected}.ref`));
  }
});

const render = (
  code: string,
  globals: Record<string, string> = { lib: 'Library' },
) => wrapChunk(code, '', globals);

test('plain entries omit the runtime object', async () => {
  const code = await render('globalThis.answer = 42;');
  assert.match(code, /^\(function \(\) \{/);
  assert.ok(code.endsWith('})();'));
});

test('external packages use readable IIFE parameter names', async () => {
  for (const [specifier, expected] of [
    ['vue', 'vue'],
    ['@vue/runtime-dom', 'vue_runtime_dom'],
    ['lodash-es', 'lodash_es'],
    ['3d-viewer', '_3d_viewer'],
    ['./utils/math.js', 'utils_math_js'],
    ['class', 'class1'],
    ['eval', 'eval1'],
    ['__proto__', 'proto'],
  ]) {
    const code = await render(
      `import { answer } from ${JSON.stringify(specifier)}; globalThis.answer = answer;`,
      { [specifier]: 'Library' },
    );
    assert.ok(code);
    assert.ok(code.includes(`function (${expected})`), code);
    assert.ok(code.includes(`${expected}.answer`), code);
    const context = vm.createContext({ Library: { answer: 42 } });
    vm.runInContext(code, context);
    assert.equal(context.answer, 42);
  }
});

test('normalized external variables avoid user bindings with decimal suffixes', async () => {
  const code = await render(
    `
      import { answer as first } from 'a-b';
      import { answer as second } from 'a_b';
      globalThis.reserved = [typeof a_b, ${Array.from({ length: 10 }, (_, index) => `typeof a_b${index}`).join(',')}];
      globalThis.result = [first, second];
    `,
    { 'a-b': 'First', a_b: 'Second' },
  );
  assert.ok(code);
  assert.ok(code.includes('a_b10.answer'));
  assert.ok(code.includes('a_b11.answer'));
  const context = vm.createContext({
    First: { answer: 1 },
    Second: { answer: 2 },
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [1, 2]);
  assert.deepEqual(Array.from(context.reserved), Array(11).fill('undefined'));
});

test('external parameters avoid top-level and nested user bindings', async () => {
  const code = await render(
    `
      import { answer as first } from 'a-b';
      import { answer as second } from '@a//__b';
      const a_b = 3;
      globalThis.result = (a_b1 => [first, second, a_b, a_b1])(4);
    `,
    { 'a-b': 'First', '@a//__b': 'Second' },
  );
  assert.ok(code);
  assert.match(code, /function \(a_b2,a_b3\)/);
  const context = vm.createContext({
    First: { answer: 1 },
    Second: { answer: 2 },
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [1, 2, 3, 4]);
});

test('wrapper avoids ordinary helper words without capturing user calls', async () => {
  const code = await render(
    `
      import { answer } from 'lib';
      const facade = 7, lib0 = 8, defaultExport = 9;
      const { link } = { link: 10 };
      globalThis.result = [answer, facade, lib0, defaultExport, link,
        typeof load, typeof exportAll, typeof provenance,
        typeof registry, typeof register, exportName('user')];
      globalThis.shadow = lib1 => answer + lib1;
    `,
  );
  assert.ok(code);
  const context = vm.createContext({
    Library: { answer: 42 },
    exportName: (value: string) => value,
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [
    42,
    7,
    8,
    9,
    10,
    ...Array(5).fill('undefined'),
    'user',
  ]);
  assert.equal(context.shadow(1), 43);
});

test('wrapper avoids declared and free Vite helper names', async () => {
  const code = await render(
    `
    import { answer } from 'lib';
    const __vite_ssr_import_0__ = 7;
    const __vite_ssr_exports__ = 8;
    globalThis.result = [answer, __vite_ssr_import_0__, __vite_ssr_exports__,
      typeof __vite_ssr_import__, typeof __vite_ssr_exportName__,
      typeof __vite_ssr_dynamic_import__, typeof __vite_ssr_exportAll__,
      typeof __vite_ssr_import_meta__, typeof __vite_ssr_export_default__];
    globalThis.shadow = (__vite_ssr_import_0__) => answer + __vite_ssr_import_0__;
  `,
  );
  assert.ok(code);
  const context = vm.createContext({ Library: { answer: 42 } });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [
    42,
    7,
    8,
    ...Array(6).fill('undefined'),
  ]);
  assert.equal(context.shadow(1), 43);
});

test('wrapper preserves escaped names, strings and public import names', async () => {
  const code = await render(
    String.raw`
    import { __vite_ssr_import__ as value } from 'lib';
    const \u005f_vite_ssr_import_0__ = 9;
    const object = { __vite_ssr_import_0__ };
    globalThis.result = [value, object.__vite_ssr_import_0__,
      '__vite_ssr_import__', '\u005f_vite_ssr_import__',
      typeof \u005f_vite_ssr_exports__];
  `,
  );
  assert.ok(code);
  const context = vm.createContext({ Library: { __vite_ssr_import__: 42 } });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [
    42,
    9,
    '__vite_ssr_import__',
    '__vite_ssr_import__',
    'undefined',
  ]);
});
