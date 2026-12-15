import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from '../support/fixture.ts';

test.for([false, true])(
  'literal raw and inline imports keep their namespaces without the registry with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `globalThis.read = (aTxtRaw) => [aTxtRaw, import('./a.txt?raw'), import('./a.txt?raw'), import('./a.css?inline')];`,
      'a.txt': 'hello',
      'a.css': '.inline { color: red; }',
    });
    const script = await project.buildScript({}, { build: { minify } });
    assert.doesNotMatch(
      script.code,
      /Missing module registration|GM_addStyle|GM_getResourceURL/,
    );
    const context = vm.createContext({});
    vm.runInContext(script.code, context);
    const [arg, first, second, style] = context.read('local');
    assert.equal(arg, 'local');
    assert.equal(typeof first.then, 'function');
    const text = await first;
    assert.equal(text, await second);
    assert.equal(text, await context.read()[1]);
    assert.equal(text.default, 'hello');
    assert.match((await style).default, /\.inline/);
  },
);

test('dynamic inline CSS reads external URLs only when requested', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('./panel.css?inline');`,
    'panel.css': '.panel { background: url("./image.svg"); }',
    'image.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  });
  const script = await project.buildScript({
    assetPublicPath: 'https://example.test/',
  });
  let reads = 0;
  const context = vm.createContext({
    GM_getResourceURL() {
      reads++;
      return 'blob:https://example.test/image';
    },
  });
  vm.runInContext(script.code, context);
  assert.equal(reads, 0);
  assert.ok(
    (await context.load()).default.includes('blob:https://example.test/image'),
  );
  await context.load();
  assert.equal(reads, 1);
});

test.for([false, true])(
  'repeated dynamic imports keep the original evaluation failure with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `globalThis.load = () => import('./failure.js');`,
      'failure.js': `globalThis.executions++; throw new Error('module failed');`,
    });
    const script = await project.buildScript({}, { build: { minify } });
    const context = vm.createContext({ executions: 0 });
    await vm.runInContext(script.code, context);
    for (let i = 0; i < 2; i++)
      await assert.rejects(
        Promise.resolve().then(() => context.load()),
        /module failed/,
      );
    assert.equal(context.executions, 1);
  },
);

test('separate userscripts retain private lazy module caches in the same global scope', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.entries.push(() => import('./lazy.js'));`,
    'lazy.js': `globalThis.executions++; export let count = 0; export function increment() { return ++count; }`,
  });
  const script = await project.buildScript();
  type Lazy = { count: number; increment(): number };
  const entries: (() => Promise<Lazy>)[] = [];
  const existingRegistry = Object.freeze({ marker: true });
  const context = vm.createContext({
    entries,
    executions: 0,
    System: existingRegistry,
    register: existingRegistry,
  });
  await Promise.all([
    vm.runInContext(script.code, context),
    vm.runInContext(script.code, context),
  ]);
  assert.equal(entries.length, 2);
  assert.equal(context.executions, 0);
  const [first, repeated, second] = await Promise.all([
    entries[0](),
    entries[0](),
    entries[1](),
  ]);
  assert.equal(first, repeated);
  assert.notEqual(first, second);
  assert.equal(context.executions, 2);
  assert.equal(first.increment(), 1);
  assert.equal(first.count, 1);
  assert.equal(second.count, 0);
  assert.equal(context.System, existingRegistry);
  assert.equal(context.register, existingRegistry);
});

test.for([false, true])(
  'client imports preserve userWindow and grants: preserveModules=%s',
  async (preserveModules, { project }) => {
    await project.write({
      'main.js': `import { GM_getValue, GM_setValue, userWindow } from '$';
      const sandbox = 'local';
      GM_setValue('answer', GM_getValue('seed', 0) + 1);
      userWindow.close(); GM_setValue('sandbox', sandbox);`,
    });
    const script = await project.buildScript(
      { userscript: { name: 'Window API' } },
      { build: { rolldownOptions: { output: { preserveModules } } } },
    );
    const calls: unknown[] = [];
    vm.runInNewContext(script.code, {
      GM_getValue: (key: string, fallback: number) => {
        assert.equal(key, 'seed');
        assert.equal(fallback, 0);
        return 41;
      },
      GM_setValue: (...args: unknown[]) => calls.push(args),
      window: { close: () => calls.push(['close']) },
    });
    assert.deepEqual(calls, [['answer', 42], ['close'], ['sandbox', 'local']]);
    assert.match(script.code, /@grant\s+GM_getValue/);
    assert.match(script.code, /@grant\s+GM_setValue/);
    assert.match(script.code, /@grant\s+window.close/);
    assert.doesNotMatch(script.code, /@grant\s+GM_deleteValue/);
    assert.doesNotMatch(script.code, /monkey/i);
    if (preserveModules) {
      assert.match(script.code, /register\(["']virtual:client["']/);
      assert.match(script.code, /\bclient\s*=\s*link\(0\)/);
    } else {
      assert.ok(script.moduleIds.includes('\0virtual:monkey-client'));
    }
  },
);

test('lazy chunks share the GM client without shadowing client or client1', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => Promise.all([import('./one.js'), import('./two.js')]);`,
    'one.js': `import { GM_getValue } from '$';
      export const read = (client, client1) => client + client1 + GM_getValue('seed');`,
    'two.js': `import { GM_getValue } from '$'; export const value = GM_getValue('seed');`,
  });
  const script = await project.buildScript();
  assert.match(script.code, /register\(["']virtual:client["']/);
  assert.match(script.code, /register\(["']\.\/one-[\w-]+\.js["']/);
  assert.match(script.code, /\bclient2\s*=\s*link\(0\)/);
  assert.doesNotMatch(script.code, /monkey[-_]client/);
  const context = vm.createContext({ GM_getValue: () => 40 });
  vm.runInContext(script.code, context);
  const [one, two] = await context.load();
  assert.equal(one.read(1, 2), 43);
  assert.equal(two.value, 40);
});

test.for([false, true])(
  'IIFE top-level await preserves parenthesized calls with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `
        const called = await (async () => 42)();
        const chained = await (Promise.resolve({ value: 41 })).then(({ value }) => value + 1);
        const tagged = await (async () => 42)\`tag\`;
        const nested = await Promise.resolve(await (async () => 42)());
        globalThis.done([called, chained, tagged, nested, typeof called]);
      `,
    });
    const script = await project.buildScript({}, { build: { minify } });
    const completed = Promise.withResolvers<unknown[]>();
    await vm.runInNewContext(script.code, { done: completed.resolve });
    assert.deepEqual(Array.from(await completed.promise), [
      42,
      42,
      42,
      42,
      'number',
    ]);
  },
);
test.for([false, true])(
  'dynamic imports and top-level await execute with minify=%s',
  async (minify, { project }) => {
    await project.copy('async');
    const script = await project.buildScript({}, { build: { minify } });
    const completed = Promise.withResolvers<number[]>();
    const context = vm.createContext({
      console,
      setTimeout,
      done: completed.resolve,
    });
    context.self = context;
    vm.runInContext(script.code, context);
    assert.deepEqual(Array.from(await completed.promise), [1, 2, 42, 7, 8]);
  },
);
test.for([false, true])(
  'dynamic imports in a manually split chunk remain lazy and await initialization with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import { run } from './loader.js'; globalThis.ready(run);`,
      'loader.js': `export const run = () => import('./lazy.js');`,
      'lazy.js': `
        globalThis.events.push('start');
        globalThis.started();
        export const answer = await globalThis.wait;
        globalThis.events.push('end');
      `,
    });
    const script = await project.buildScript(
      {},
      {
        build: {
          minify,
          rolldownOptions: {
            output: {
              codeSplitting: {
                groups: [{ name: 'loader', test: /loader\.js$/ }],
              },
            },
          },
        },
      },
    );
    const ready = Promise.withResolvers<() => Promise<{ answer: number }>>();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<number>();
    const events: string[] = [];
    const context = vm.createContext({
      console,
      setTimeout,
      ready: ready.resolve,
      started: started.resolve,
      wait: release.promise,
      events,
    });
    context.self = context;
    vm.runInContext(script.code, context);
    const run = await ready.promise;
    assert.deepEqual(events, []);
    const lazy = run();
    await started.promise;
    assert.deepEqual(events, ['start']);
    release.resolve(42);
    const namespace = await lazy;
    assert.equal(namespace.answer, 42);
    assert.deepEqual(events, ['start', 'end']);
    assert.equal(await run(), namespace);
    assert.deepEqual(events, ['start', 'end']);
  },
);
test('parenthesized top-level await builds without import or export syntax', async ({
  project,
}) => {
  await project.write({
    'main.js':
      'const value = await (async () => 42)(); globalThis.done([value, typeof value]);',
  });
  const script = await project.buildScript();
  const completed = Promise.withResolvers<unknown[]>();
  await vm.runInNewContext(script.code, { done: completed.resolve });
  assert.deepEqual(Array.from(await completed.promise), [42, 'number']);
});
test('external globals preserve static and dynamic imports without bundling the dependency', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.2.3',
      type: 'module',
      main: 'index.js',
    }),
    'node_modules/fixture-lib/index.js': `throw new Error('must remain external');`,
    'main.js': `import { answer } from 'fixture-lib'; const lazy = await import('fixture-lib'); globalThis.done([answer(), lazy.answer()]);`,
  });
  const script = await project.buildScript({
    externalGlobals: {
      'fixture-lib': {
        name: 'FixtureLib',
        url: ['https://example.test/library.js'],
      },
    },
  });
  const completed = Promise.withResolvers<number[]>();
  const context = vm.createContext({
    console,
    URL,
    setTimeout,
    FixtureLib: { answer: () => 42 },
    done: completed.resolve,
  });
  context.self = context;
  vm.runInContext(script.code, context);
  assert.deepEqual(Array.from(await completed.promise), [42, 42]);
  assert.match(script.code, /@require\s+https:\/\/example.test\/library.js/);
  assert.doesNotMatch(script.code, /must remain external/);
});
test('external CSS infers raw, inline and URL loaders without injecting their contents', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.2.3',
      main: 'index.js',
    }),
    'node_modules/fixture-lib/index.js': '',
    'node_modules/fixture-lib/style.css': '.fixture { color: red; }',
    'main.js': `import 'fixture-lib/style.css'; import raw from 'fixture-lib/style.css?raw'; import inline from 'fixture-lib/style.css?inline'; import url from 'fixture-lib/style.css?url'; globalThis.result = [raw, inline, url];`,
  });
  const imports = [
    'fixture-lib/style.css',
    'fixture-lib/style.css?raw',
    'fixture-lib/style.css?inline',
    'fixture-lib/style.css?url',
  ];
  const script = await project.buildScript({
    externalResources: Object.fromEntries(
      imports.map((name) => [name, { url: 'https://example.test/style.css' }]),
    ),
  });
  const styles: string[] = [];
  const reads: string[] = [];
  const context = vm.createContext({
    GM_addStyle: (css: string) => styles.push(css),
    GM_getResourceText: (name: string) => {
      reads.push(name);
      if (name.endsWith('?inline')) return '.inline {}';
      if (name.endsWith('?raw')) return '.raw {}';
      return '.fixture { color: red; }';
    },
    GM_getResourceURL: (name: string) => {
      assert.equal(name, 'resource:' + imports[3]);
      return 'data:application;base64,YQ==';
    },
  });
  vm.runInContext(script.code, context);
  assert.deepEqual(styles, ['.fixture { color: red; }']);
  assert.deepEqual(
    reads.sort(),
    imports
      .slice(0, 3)
      .map((name) => 'resource:' + name)
      .sort(),
  );
  assert.deepEqual(Array.from(context.result), [
    '.raw {}',
    '.inline {}',
    'data:text/css;base64,YQ==',
  ]);
  assert.equal(script.code.match(/@resource\s/g)?.length, 4);
});
test('lazy inline CSS returns external text without requesting style injection', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.result = import('theme?v=1&inline').then(m => m.default);`,
  });
  const script = await project.buildScript({
    externalResources: {
      'theme?v=1&inline': { url: 'https://example.test/theme.css' },
    },
  });
  assert.match(script.code, /@grant\s+GM_getResourceText/);
  assert.doesNotMatch(script.code, /@grant\s+GM_addStyle/);
  const context = vm.createContext({ GM_getResourceText: () => '.theme {}' });
  vm.runInContext(script.code, context);
  assert.equal(await context.result, '.theme {}');
});
test('CSS, lazy Sass, empty Sass and style imports preserve their side effects', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './base.css'; import './empty.scss'; import sheet from './sheet.css?style'; await import('./lazy.scss'); globalThis.done([sheet(), sheet()]);`,
    'base.css': '.base { color: red; }',
    'empty.scss': '// empty styles must not break bundling',
    'sheet.css': '.sheet { color: green; }',
    'lazy.scss': '$color: blue; .lazy { color: $color; }',
  });
  const script = await project.buildScript({});
  const styles: string[] = [];
  const completed = Promise.withResolvers<
    {
      textContent: string;
    }[]
  >();
  const context = vm.createContext({
    console,
    setTimeout,
    done: completed.resolve,
    GM_addStyle: (css: string) => styles.push(css),
    document: {
      createElement: (tag: string) => {
        assert.equal(tag, 'style');
        return {
          textContent: '',
        };
      },
    },
  });
  context.self = context;
  vm.runInContext(script.code, context);
  const [first, second] = await completed.promise;
  assert.notEqual(first, second);
  assert.match(first.textContent, /\.sheet\s*\{/);
  assert.equal(first.textContent, second.textContent);
  assert.match(styles.join(''), /\.base\s*\{/);
  assert.match(styles.join(''), /\.lazy\s*\{/);
});
