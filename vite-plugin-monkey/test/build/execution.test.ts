import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  resolveConfig,
  type InlineConfig,
  type Plugin,
  type Rolldown,
} from 'vite';
import monkey from '../../src/node/index.ts';
import { test } from '../support/fixture.ts';

test('external global bindings are available during synchronous startup', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { answer } from 'fixture-lib'; events.push(answer());`,
    'node_modules/fixture-lib/package.json':
      '{"name":"fixture-lib","version":"1.0.0","main":"index.js"}',
    'node_modules/fixture-lib/index.js':
      'throw new Error("must remain external");',
  });
  const script = await project.buildScript({
    externalGlobals: {
      'fixture-lib': {
        name: 'FixtureLib',
        url: ['https://example.test/library.js'],
      },
    },
  });
  const events: number[] = [];
  vm.runInNewContext(script.code, { events, FixtureLib: { answer: () => 42 } });
  assert.deepEqual(events, [42]);
});

test('Vite minification is opt-in and preserves synchronous startup', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './effect.js'; globalThis.answer = 42;`,
    'effect.js': `globalThis.effect = true;`,
  });
  const build = async (minify: boolean | 'oxc') =>
    (await project.buildScript({}, { build: { minify } })).code;
  const readable = (await project.buildScript()).code;
  const compressed = await build('oxc');
  assert.equal(await build(false), readable);
  assert.equal(await build(true), compressed);
  assert.ok(compressed.length < readable.length);
  const context = vm.createContext({});
  vm.runInContext(compressed, context);
  assert.equal(context.answer, 42);
  assert.equal(context.effect, true);
});

test.for([false, true])(
  'only formats main and Worker chunks when minification is off: minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import W from './worker.js?worker'; globalThis.worker = new W();`,
      'worker.js': 'self.postMessage(42);',
    });
    // Add markers after Vite minifies each chunk, before Monkey assembles it.
    const mark = (name: string): Plugin => ({
      name: `mark-${name}`,
      generateBundle: {
        order: 'pre',
        handler(_, bundle) {
          for (const item of Object.values(bundle)) {
            if (item.type === 'chunk') item.code += `\n/* ${name} */`;
          }
        },
      },
    });
    const script = await project.buildScript(
      {},
      {
        build: { minify },
        plugins: [mark('main-chunk')],
        worker: { plugins: () => [mark('worker-chunk')] },
      },
    );
    assert.equal(script.code.includes('/* main-chunk */'), minify);
    assert.equal(script.code.includes('/* worker-chunk */'), minify);
  },
);

test('preserves the Vite minifier, its options and client overrides', async ({
  project,
}) => {
  for (const override of [false, true]) {
    const config = await resolveConfig(
      {
        root: project.root,
        configFile: false,
        plugins: [monkey({ entry: 'main.js' })],
        build: { minify: 'terser', terserOptions: { maxWorkers: 2 } },
        environments: override
          ? { client: { build: { minify: 'esbuild' } } }
          : undefined,
      },
      'build',
    );
    const { build } = config.environments.client;
    assert.equal(build.minify, override ? 'esbuild' : 'terser');
    assert.equal(build.terserOptions.maxWorkers, 2);
  }
});

function capture(minify: boolean) {
  let chunks: Rolldown.OutputChunk[] = [];
  const config: InlineConfig = {
    build: {
      minify,
    },
    plugins: [
      {
        name: 'capture-intermediate-chunks',
        generateBundle: {
          order: 'pre',
          handler(_, bundle) {
            chunks = Object.values(bundle).filter(
              (item) => item.type === 'chunk',
            );
          },
        },
      },
    ],
  };
  return { config, chunks: () => chunks };
}

test.for([false, true])(
  'synchronous startup, bindings and dependency order: %j',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import { value, increment } from './value.js'; import './effect.js'; increment(); events.push('entry:' + value);`,
      'value.js': `events.push('value'); export let value = 1; export function increment() { value++; }`,
      'effect.js': `events.push('effect');`,
    });
    const probe = capture(minify);
    const script = await project.buildScript({}, probe.config);
    assert.equal(probe.chunks().length, 1);
    const events: string[] = [];
    const tick = Promise.resolve().then(() => events.push('microtask'));
    vm.runInNewContext(script.code, { events });
    assert.deepEqual(events, ['value', 'effect', 'entry:2']);
    await tick;
    assert.deepEqual(events, ['value', 'effect', 'entry:2', 'microtask']);
    assert.doesNotMatch(script.code, /__vite_ssr_|Missing module registration/);
  },
);

test.for([false, true])(
  'synchronous startup throws before returning: %j',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import './effect.js'; throw new Error('startup failed');`,
      'effect.js': `events.push('effect');`,
    });
    const probe = capture(minify);
    const script = await project.buildScript({}, probe.config);
    assert.equal(probe.chunks().length, 1);
    const events: string[] = [];
    assert.throws(
      () => vm.runInNewContext(script.code, { events }),
      /startup failed/,
    );
    assert.deepEqual(events, ['effect']);
  },
);

test.for([false, true])(
  'single chunk runs before its first top-level await: minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `events.push('before'); await gate; events.push('after'); done();`,
    });
    const script = await project.buildScript({}, { build: { minify } });
    const gate = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const events: string[] = [];
    vm.runInNewContext(script.code, {
      events,
      gate: gate.promise,
      done: done.resolve,
    });
    assert.deepEqual(events, ['before']);
    gate.resolve();
    await done.promise;
    assert.deepEqual(events, ['before', 'after']);
  },
);

test('static chunk cycles link hoisted functions and execute synchronously', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { result } from './a.js'; events.push(result);`,
    'a.js': `import { result } from './b.js'; export function answer() { return 42; } export { result };`,
    'b.js': `import { answer } from './a.js'; export const result = answer();`,
  });
  const probe = capture(false);
  const script = await project.buildScript({}, probe.config);
  assert.equal(probe.chunks().length, 1);
  const events: number[] = [];
  vm.runInNewContext(script.code, { events });
  assert.deepEqual(events, [42]);
});

test('single chunk resumes after a static dependency awaits', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './waiting.js'; import './sibling.js'; events.push('entry'); done();`,
    'waiting.js': `events.push('waiting'); await gate; events.push('resolved');`,
    'sibling.js': `events.push('sibling');`,
  });
  const probe = capture(false);
  const script = await project.buildScript({}, probe.config);
  assert.equal(probe.chunks().length, 1);
  const gate = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const events: string[] = [];
  vm.runInNewContext(script.code, {
    events,
    gate: gate.promise,
    done: done.resolve,
  });
  assert.deepEqual(events, ['waiting']);
  gate.resolve();
  await done.promise;
  assert.deepEqual(events, ['waiting', 'resolved', 'sibling', 'entry']);
});

test('local dynamic imports stay in the entry and defer evaluation', async ({
  project,
}) => {
  await project.write({
    'main.js': `events.push('entry'); globalThis.load = () => import('./lazy.js');`,
    'lazy.js': `events.push('lazy'); export const answer = 42;`,
  });
  const probe = capture(false);
  const script = await project.buildScript({}, probe.config);
  assert.equal(probe.chunks().length, 1);
  const events: string[] = [];
  const context = vm.createContext({ events });
  vm.runInContext(script.code, context);
  assert.deepEqual(events, ['entry']);
  const first = context.load();
  const second = context.load();
  assert.deepEqual(events, ['entry']);
  assert.equal(await first, await second);
  assert.deepEqual(events, ['entry', 'lazy']);
});

test('CSS injection precedes synchronous entry execution without a module runtime', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css'; events.push('entry');`,
    'style.css': 'body { color: red; }',
  });
  const script = await project.buildScript();
  const events: string[] = [];
  vm.runInNewContext(script.code, {
    events,
    GM_addStyle: () => events.push('css'),
  });
  assert.deepEqual(events, ['css', 'entry']);
  assert.doesNotMatch(script.code, /__vite_ssr_|Missing module registration/);
});

test.for(
  [false, true].flatMap((css) =>
    [false, true].flatMap((polyfill) =>
      [false, true].map((minify) => ({ css, polyfill, minify })),
    ),
  ),
)(
  'the real entry starts after its CSS and polyfill dependencies: %j',
  async ({ css, polyfill, minify }, { project }) => {
    await project.write({
      'main.js': `${css ? "import './style.css';" : ''}
        import './effect.js'; events.push('entry');
        globalThis.load = () => import('./lazy.js');`,
      'effect.js': `events.push('effect');`,
      'lazy.js': `events.push('lazy'); export const answer = 42;`,
      'style.css': 'body { color: red; }',
    });
    const polyfillId = '\0vite/legacy-polyfills';
    const script = await project.buildScript(
      {},
      {
        plugins: polyfill
          ? [
              {
                name: 'test-polyfill-entry',
                buildStart() {
                  this.emitFile({
                    type: 'chunk',
                    id: polyfillId,
                    fileName: 'polyfills.js',
                  });
                },
                resolveId(id) {
                  if (id === polyfillId) return id;
                },
                load(id) {
                  if (id === polyfillId) return `events.push('polyfill');`;
                },
              },
            ]
          : [],
        build: {
          minify,
          rolldownOptions: {
            output: {
              codeSplitting: true,
              entryFileNames: 'nested/[name].js',
            },
          },
        },
      },
    );
    assert.doesNotMatch(script.code, /virtual:entry/);
    const events: string[] = [];
    const context = vm.createContext({
      events,
      GM_addStyle: () => events.push('css'),
    });
    const expected = [
      ...(polyfill ? ['polyfill'] : []),
      ...(css ? ['css'] : []),
      'effect',
      'entry',
    ];
    vm.runInContext(script.code, context);
    assert.deepEqual(events, expected);
    const lazy = await context.load();
    assert.equal(lazy.answer, 42);
    assert.equal(await context.load(), lazy);
    assert.deepEqual(events, [...expected, 'lazy']);
  },
);

test('an additional emitted JS entry cannot replace the userscript', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.started = true;' });
  await assert.rejects(
    project.buildScript(
      {},
      {
        plugins: [
          {
            name: 'extra-entry',
            buildStart() {
              this.emitFile({ type: 'chunk', id: 'virtual:extra' });
            },
            resolveId(id) {
              if (id === 'virtual:extra') return id;
            },
            load(id) {
              if (id === 'virtual:extra') return 'globalThis.extra=true;';
            },
          },
        ],
      },
    ),
    /Expected one userscript entry chunk/,
  );
});
test('one client chunk keeps a lazy cycle and ignores the entry export', async ({
  project,
}) => {
  await project.write({
    'main.js': "export const seed=41; globalThis.load=()=>import('./lazy.js');",
    'lazy.js':
      "import {seed} from './main.js'; globalThis.runs++; export const value=seed+1;",
  });
  const probe = capture(false);
  const script = await project.buildScript({}, probe.config);
  assert.equal(probe.chunks().length, 1);
  const context = vm.createContext({ runs: 0 });
  vm.runInContext(script.code, context);
  assert.equal(context.runs, 0);
  const lazy = await context.load();
  assert.equal(lazy.value, 42);
  assert.equal(await context.load(), lazy);
  assert.equal(context.runs, 1);
});
