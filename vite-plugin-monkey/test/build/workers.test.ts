import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { mergeConfig } from 'vite';
import type { InlineConfig, Rolldown } from 'vite';
import monkey from '../../src/node/index.ts';
import { createModuleRegistry } from '../../src/node/modules/runtime.ts';
import type { WorkerDefinition } from '../../src/node/workers/graph.ts';
import type { MonkeyOptions } from '../../src/node/types.ts';
import { test } from '../support/fixture.ts';
import {
  nextBuild,
  buildOutput,
  userScript,
  type TestProject,
} from '../support/project.ts';

const publicPath = 'https://example.com/releases/v1/';
async function buildWorker(
  project: TestProject,
  options: Partial<MonkeyOptions> = {},
  config: InlineConfig = {},
) {
  const result = await project.build(
    mergeConfig(
      {
        plugins: [
          monkey({
            entry: 'main.js',
            output: { script: 'worker.user.js' },
            assets: { publicPath },
            ...options,
          }),
        ],
      },
      config,
    ),
  );
  const output = buildOutput(result);
  const script = userScript(result);
  assert.doesNotMatch(script.code, /__MONKEY_WORKER_(?:GRAPH|URL)__/);
  for (const item of output) {
    assert.ok(!item.fileName.endsWith('.monkey.js'), item.fileName);
    if (item.type === 'asset') {
      assert.doesNotMatch(item.source.toString(), /__MONKEY_WORKER_GRAPH__/);
      if (item.fileName.endsWith('.js') || item.fileName.endsWith('.mjs'))
        assert.doesNotMatch(
          item.source.toString(),
          /globalThis\["(?:__monkeyRegister|__MONKEY_WORKER_ASSET_URL__)/,
        );
    }
  }
  return { output, script };
}

const resources = (code: string) =>
  new Map(
    [...code.matchAll(/@resource\s+(\S+)\s+(\S+)/g)].map((match) => [
      match[1],
      match[2],
    ]),
  );

test.for([false, 'oxc'] as const)(
  'preserves Vite inline Worker source and wrapper without the adapter: minify=%s',
  async (minify, { project }) => {
    const payload = '中文 🐒 "double" \'single\' \\path\nline\u2028\u2029 $&';
    await project.write({
      'main.js': `import W from './worker.js?worker&inline'; globalThis.worker = new W({ name: 'native-inline' });`,
      'worker.js': `
        import { text } from './text.js';
        export const answer = await Promise.resolve(42);
        for await (const value of [answer]) {
          self.onmessage = () => self.postMessage({ value, text, url: import.meta.url });
        }
      `,
      'text.js': `export const text = ${JSON.stringify(payload)};`,
    });
    let original = '';
    const { output, script } = await buildWorker(
      project,
      { userscript: { grant: 'none' } },
      {
        build: { minify },
        worker: {
          plugins: () => [
            {
              name: 'capture-native-worker-source',
              generateBundle(_, bundle) {
                const entry = Object.values(bundle).find(
                  (item) => item.type === 'chunk' && item.isEntry,
                );
                assert.ok(entry?.type === 'chunk');
                original = entry.code;
              },
            },
          ],
        },
      },
    );
    let blob: Blob | undefined;
    let workerOptions: WorkerOptions | undefined;
    const context = vm.createContext({
      Blob,
      URL: {
        createObjectURL(value: Blob) {
          blob = value;
          return 'blob:fixture';
        },
      },
      Worker: class extends EventTarget {
        constructor(url: string, options: WorkerOptions) {
          super();
          assert.equal(url, 'blob:fixture');
          workerOptions = options;
        }
      },
    });
    context.self = context;
    vm.runInContext(script.code, context);
    assert.ok(blob);
    assert.equal(
      await blob.text(),
      'URL.revokeObjectURL(import.meta.url);' + original,
    );
    assert.equal(workerOptions?.type, 'module');
    assert.equal(workerOptions?.name, 'native-inline');
    assert.doesNotMatch(
      script.code,
      /__monkeyRegister|MessageChannel|GM_getResourceURL/,
    );
    assert.equal(resources(script.code).size, 0);
    assert.deepEqual(
      output.map((item) => item.fileName),
      ['worker.user.js'],
    );
  },
);

test.for([
  [
    'static import',
    `import { answer } from 'external'; self.postMessage(answer);`,
    /Unresolved module/,
  ],
  [
    're-export',
    `export * from 'external';`,
    /explicit exports|Unresolved module/,
  ],
  [
    'dynamic expression',
    `self.onmessage = ({ data }) => import(/* @vite-ignore */ data);`,
    /statically known import/,
  ],
] as const)(
  'does not bypass unresolved inline Worker dependencies: %s',
  async ([, worker, error], { project }) => {
    await project.write({
      'main.js': `import W from './worker.js?worker&inline'; new W();`,
      'worker.js': worker,
    });
    await assert.rejects(
      buildWorker(
        project,
        {},
        {
          worker: {
            rolldownOptions: { external: ['external'] },
            plugins: () => [
              {
                name: 'clear-worker-dependency-metadata',
                generateBundle(_, bundle) {
                  // Remaining syntax must still be checked when metadata is incomplete.
                  for (const item of Object.values(bundle)) {
                    if (item.type !== 'chunk') continue;
                    item.imports = [];
                    item.dynamicImports = [];
                  }
                },
              },
            ],
          },
        },
      ),
      error,
    );
  },
);

test.for([
  [
    'sharedworker query',
    `import W from './worker.js?sharedworker'; new W();`,
    /SharedWorker is not supported/,
  ],
  [
    'sharedworker URL',
    `new SharedWorker(new URL('./worker.js', import.meta.url));`,
    /SharedWorker is not supported/,
  ],
  [
    'worker URL export',
    `import url from './worker.js?worker&url'; console.log(url);`,
    /worker&url/,
  ],
  [
    'nested query',
    `import W from './worker.js?worker'; new W();`,
    /Nested Workers/,
  ],
  [
    'nested constructor',
    `import W from './worker.js?worker'; new W();`,
    /Nested Workers/,
  ],
  [
    'GM import',
    `import W from './worker.js?worker'; new W();`,
    /GM APIs are not available/,
  ],
] as const)(
  'rejects unsupported Worker boundary: %s',
  async ([name, main, error], { project }) => {
    const worker =
      name === 'nested query'
        ? `import Child from './child.js?worker'; new Child();`
        : name === 'nested constructor'
          ? `new Worker(new URL('./child.js', import.meta.url));`
          : name === 'GM import'
            ? `import { GM_getValue } from '$'; postMessage(GM_getValue('answer'));`
            : 'self.onmessage = () => self.postMessage(42);';
    await project.write({
      'main.js': main,
      'worker.js': worker,
      'child.js': 'postMessage(1);',
    });
    await assert.rejects(buildWorker(project), error);
  },
);

test('resource Workers require permissions while inline Workers permit grant none', async ({
  project,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker'; globalThis.worker = new W();`,
    'worker.js': `self.onmessage = () => self.postMessage(42);`,
  });
  await assert.rejects(
    buildWorker(project, { userscript: { grant: 'none' } }),
    /require.*GM_getResourceURL|remove grant/,
  );
  const { output, script } = await buildWorker(project, {
    userscript: { grant: 'none' },
    assets: {},
  });
  assert.match(script.code, /@grant\s+none/);
  assert.equal(resources(script.code).size, 0);
  assert.deepEqual(
    output.map((item) => item.fileName),
    ['worker.user.js'],
  );
});

test.for(['?worker', '?worker&inline'])(
  'embeds Worker modules as JavaScript strings: %s',
  async (query, { project }) => {
    await project.write({
      'main.js': `import W from './worker.js${query}'; globalThis.worker = new W();`,
      'worker.js': `self.onmessage = async () => self.postMessage((await import('./lazy.js')).answer);`,
      'lazy.js': `export const answer = 42;`,
    });
    const { output, script } = await buildWorker(
      project,
      query === '?worker' ? { assets: {} } : {},
    );
    let definition: WorkerDefinition | undefined;
    const context = vm.createContext({
      URL,
      Blob,
      MessageChannel,
      AbortController,
      Worker: class extends EventTarget {
        terminate() {}
        postMessage(value: WorkerDefinition) {
          definition = value;
        }
      },
    });
    try {
      vm.runInContext(script.code, context);
      assert.ok(definition);
      const modules = Object.values(definition.modules);
      assert.equal(modules.length, 2);
      for (const module of modules) {
        assert.equal(module.resource, undefined);
        assert.ok(module.source);
        assert.match(module.source, /__monkeyRegister/);
        assert.doesNotMatch(module.source, /globalThis\["__monkeyRegister/);
        new vm.Script(module.source);
      }
      assert.deepEqual(
        output.map((item) => item.fileName),
        ['worker.user.js'],
      );
    } finally {
      context.worker?.terminate();
    }
  },
);

test('Worker publicDir URL and import resources retain bytes and metadata', async ({
  project,
}) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg"><text>public</text></svg>';
  await project.write({
    'main.js': `import W from './worker.js?worker'; new W();`,
    'worker.js': `import imported from '/public.svg?url'; self.onmessage = () => self.postMessage([imported, new URL('/public.svg', import.meta.url).href]);`,
    'public/public.svg': svg,
  });
  const { output, script } = await buildWorker(project);
  assert.equal(
    resources(script.code).get('public.svg'),
    publicPath + 'public.svg',
  );
  const asset = output.find((item) => item.fileName === 'public.svg');
  assert.ok(asset?.type === 'asset');
  assert.equal(Buffer.from(asset.source).toString(), svg);
  const workerCode = output
    .filter((item) => item.type === 'asset')
    .filter((item) => item.fileName.endsWith('.js'))
    .map((item) => item.source.toString())
    .join('\n');
  assert.match(workerCode, /__MONKEY_WORKER_ASSET_URL__/);
  assert.doesNotMatch(
    workerCode,
    /__MONKEY_WORKER_ASSET_START__|__VITE_PUBLIC_ASSET__/,
  );
});

test('a single inline Worker chunk still uses the bridge for external assets', async ({
  project,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker&inline'; new W();`,
    'worker.js': `import init from './answer.wasm?init'; self.onmessage = async () => self.postMessage((await init()).exports.answer());`,
    'answer.wasm': Buffer.from(
      'AGFzbQEAAAABBQFgAAF/AwIBAAcKAQZhbnN3ZXIAAAoGAQQAQSoL',
      'base64',
    ),
  });
  const { output, script } = await buildWorker(project);
  assert.match(script.code, /MessageChannel/);
  assert.match(script.code, /__monkeyRegister/);
  const files = output.filter((item) => item.type === 'asset');
  assert.equal(files.length, 1);
  assert.ok(files[0].fileName.endsWith('.wasm'));
  assert.deepEqual(
    [...resources(script.code)],
    [[files[0].fileName, publicPath + files[0].fileName]],
  );
});

test('Worker assets distinguish emitted filenames containing # from URL fragments', async ({
  project,
}) => {
  const emittedName = 'media/图#标.svg';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g id="icon"/></svg>';
  await project.write({
    'main.js': `import W from './worker.js?worker'; new W();`,
    'worker.js': `
      import emitted from './picture.svg';
      import publicAsset from '/public.svg?url';
      self.postMessage([
        emitted,
        new URL('./picture.svg#symbol', import.meta.url).href,
        publicAsset,
        new URL('/public.svg#symbol', import.meta.url).href,
      ]);
    `,
    'picture.svg': svg,
    'public/public.svg': svg,
  });
  const { output, script } = await buildWorker(
    project,
    {},
    {
      worker: {
        rolldownOptions: { output: { assetFileNames: () => emittedName } },
      },
    },
  );
  const metadata = resources(script.code);
  assert.equal(
    metadata.get(emittedName),
    publicPath + 'media/' + encodeURIComponent('图#标.svg'),
  );
  assert.equal(metadata.get('public.svg'), publicPath + 'public.svg');
  assert.equal(metadata.size, 3);
  for (const name of [emittedName, 'public.svg']) {
    const asset = output.find((item) => item.fileName === name);
    assert.ok(asset?.type === 'asset');
    assert.equal(Buffer.from(asset.source).toString(), svg);
  }
  const modules = output.filter(
    (item) => item.type === 'asset' && item.fileName.endsWith('.js'),
  );
  assert.equal(modules.length, 1);
  const worker = modules[0];
  assert.ok(worker.type === 'asset');
  const names: string[] = [];
  let result: string[] = [];
  const registry = createModuleRegistry(async () => {
    throw new Error('Unexpected module load');
  });
  vm.runInNewContext(Buffer.from(worker.source).toString(), {
    __monkeyRegister: registry.register,
    URL,
    __MONKEY_WORKER_ASSET_URL__(name: string) {
      names.push(name);
      assert.ok(name === emittedName || name === 'public.svg');
      return name === emittedName
        ? 'blob:https://example.test/emitted'
        : 'blob:https://example.test/public';
    },
    self: {
      postMessage(values: string[]) {
        result = Array.from(values);
      },
    },
  });
  await registry.importModule('./' + worker.fileName);
  assert.deepEqual(new Set(names), new Set([emittedName, 'public.svg']));
  assert.deepEqual(result, [
    'blob:https://example.test/emitted',
    'blob:https://example.test/emitted#symbol',
    'blob:https://example.test/public',
    'blob:https://example.test/public#symbol',
  ]);
});

test.for(['iife', 'es'] as const)(
  'preserves custom worker naming and split modules with worker.format %s',
  async (format, { project }) => {
    let viteModuleNames: string[] = [];
    await project.write({
      'main.js': `import W from './worker.js?worker'; new W();`,
      'worker.js': `import picture from './picture.svg'; self.onmessage = async () => self.postMessage([picture, (await import('./lazy.js')).answer]);`,
      'lazy.js': `export const answer = await Promise.resolve(42);`,
      'picture.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    const { output, script } = await buildWorker(
      project,
      {},
      {
        worker: {
          format,
          plugins: () => [
            {
              name: 'capture-vite-worker-filenames',
              generateBundle(_, bundle) {
                viteModuleNames = Object.values(bundle)
                  .filter((item) => item.type === 'chunk')
                  .map((item) => item.fileName)
                  .sort();
              },
            },
          ],
          rolldownOptions: {
            output: {
              entryFileNames: 'workers/[name]-[hash].mjs',
              chunkFileNames: 'chunks/[name]-[hash].mjs',
              assetFileNames: () => 'media/[name]-[hash][extname]',
            },
          },
        },
        build: { minify: 'oxc' },
      },
    );
    const metadata = resources(script.code);
    assert.equal(metadata.size, 3);
    assert.equal(viteModuleNames.length, 2);
    assert.deepEqual(
      output
        .filter((item) => item.fileName.endsWith('.mjs'))
        .map((item) => item.fileName)
        .sort(),
      viteModuleNames,
    );
    for (const name of viteModuleNames) {
      const module = output.find((item) => item.fileName === name);
      assert.ok(module?.type === 'asset');
      assert.match(module.source.toString(), /__monkeyRegister/);
    }
    for (const directory of ['workers/', 'chunks/', 'media/']) {
      const filename = [...metadata.keys()].find((name) =>
        name.startsWith(directory),
      );
      assert.ok(filename, `Missing ${directory}`);
      assert.equal(metadata.get(filename), publicPath + filename);
      assert.ok(output.some((item) => item.fileName === filename));
    }
    assert.match(script.code, /@grant\s+GM_getResourceURL/);
  },
);

test.for([false, true])(
  'shared entry inline/regular imports and main-thread assets are not removed or duplicated: inlineFirst=%s',
  async (inlineFirst, { project }) => {
    await project.write({
      'main.js': `${inlineFirst ? "import Inline from './worker.js?worker&inline'; import W from './worker.js?worker';" : "import W from './worker.js?worker'; import Inline from './worker.js?worker&inline';"} import picture from './picture.svg'; globalThis.probes = [new W(), new Inline(), picture];`,
      'worker.js': `import picture from './picture.svg'; self.onmessage = async () => self.postMessage([picture, (await import('./lazy.js')).answer]);`,
      'lazy.js': `export const answer = 42;`,
      'picture.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    const { output, script } = await buildWorker(project);
    const metadata = resources(script.code);
    const files = output.filter((item) => item.type === 'asset');
    assert.equal(
      files.filter((item) => item.fileName.endsWith('.svg')).length,
      1,
    );
    assert.equal(
      files.filter((item) => item.fileName.endsWith('.js')).length,
      2,
    );
    assert.equal(metadata.size, 3);
    assert.equal([...script.code.matchAll(/@resource\s/g)].length, 3);
    for (const file of files)
      assert.equal(metadata.get(file.fileName), publicPath + file.fileName);
  },
);

test(
  'watch switches inline Workers between native and resource-adapted output',
  { timeout: 20_000 },
  async ({ project }) => {
    const nativeWorker = 'self.onmessage = () => self.postMessage(42);';
    await project.write({
      'main.js': `import W from './worker.js?worker&inline'; globalThis.worker = new W();`,
      'worker.js': nativeWorker,
      'picture.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    let output: Rolldown.OutputBundle = {};
    const watcher = await project.build({
      build: { watch: {}, write: true },
      plugins: [
        monkey({
          entry: 'main.js',
          output: { script: 'worker.user.js' },
          assets: { publicPath },
        }),
        {
          name: 'capture-inline-worker-output',
          writeBundle(_, bundle) {
            output = bundle;
          },
        },
      ],
    });
    const script = () => {
      const item = output['worker.user.js'];
      assert.ok(item?.type === 'chunk');
      assert.doesNotMatch(item.code, /__MONKEY_WORKER_(?:GRAPH|URL)__/);
      return item.code;
    };
    const assertNative = () => {
      assert.doesNotMatch(
        script(),
        /__monkeyRegister|MessageChannel|GM_getResourceURL/,
      );
      assert.deepEqual(Object.keys(output).sort(), [
        'worker.local.user.js',
        'worker.user.js',
      ]);
    };
    await nextBuild(watcher);
    assertNative();
    const changedMain = nextBuild(watcher);
    await fs.writeFile(
      path.join(project.root, 'main.js'),
      `import W from './worker.js?worker&inline'; globalThis.worker = new W({ name: 'updated' });`,
    );
    await changedMain;
    assertNative();
    const changedWorker = nextBuild(watcher);
    await fs.writeFile(
      path.join(project.root, 'worker.js'),
      `import image from './picture.svg'; self.onmessage = () => self.postMessage(image);`,
    );
    await changedWorker;
    assert.match(script(), /__monkeyRegister/);
    assert.equal(resources(script()).size, 1);
    const restoredWorker = nextBuild(watcher);
    await fs.writeFile(path.join(project.root, 'worker.js'), nativeWorker);
    await restoredWorker;
    assertNative();
  },
);

test(
  'watch refreshes public Worker assets and drops removed Worker resources',
  { timeout: 20_000 },
  async ({ project }) => {
    const { root } = project;
    await project.write({
      'main.js': `import W from './worker.js?worker'; globalThis.worker = new W();`,
      'worker.js': `import picture from '/a.svg?url'; self.onmessage = () => self.postMessage(picture);`,
      'public/a.svg': '<svg>first</svg>',
      'public/b.svg': '<svg>second</svg>',
    });
    let output: Rolldown.OutputBundle = {};
    const watcher = await project.build({
      build: { watch: {}, write: true },
      plugins: [
        monkey({
          entry: 'main.js',
          output: { script: 'worker.user.js' },
          assets: { publicPath },
        }),
        {
          name: 'capture-worker-output',
          writeBundle(_, bundle) {
            output = bundle;
          },
        },
      ],
    });

    const script = () => {
      const item = output['worker.user.js'];
      assert.ok(item?.type === 'chunk');
      const installer = output['worker.local.user.js'];
      assert.ok(installer?.type === 'asset');
      assert.deepEqual(
        resources(installer.source.toString()),
        resources(item.code),
      );
      for (const asset of Object.values(output)) {
        if (
          asset === installer ||
          asset.type !== 'asset' ||
          !asset.fileName.endsWith('.js')
        )
          continue;
        assert.doesNotMatch(asset.source.toString(), /__MONKEY_WORKER_GRAPH__/);
        assert.match(asset.source.toString(), /__monkeyRegister/);
      }
      return item.code;
    };
    await nextBuild(watcher);
    assert.ok(resources(script()).has('a.svg'));
    const initialResources = [...resources(script())];
    const changedMain = nextBuild(watcher);
    await fs.writeFile(
      path.join(root, 'main.js'),
      `import W from './worker.js?worker'; globalThis.worker = new W({ name: 'updated' });`,
    );
    await changedMain;
    assert.deepEqual([...resources(script())], initialResources);
    const changedAsset = nextBuild(watcher);
    await fs.writeFile(path.join(root, 'public/a.svg'), '<svg>changed</svg>');
    await changedAsset;
    const asset = output['a.svg'];
    assert.ok(asset?.type === 'asset');
    assert.equal(Buffer.from(asset.source).toString(), '<svg>changed</svg>');
    const changedImport = nextBuild(watcher);
    await fs.writeFile(
      path.join(root, 'worker.js'),
      `import picture from '/b.svg?url'; self.onmessage = () => self.postMessage(picture);`,
    );
    await changedImport;
    assert.ok(!resources(script()).has('a.svg'));
    assert.ok(resources(script()).has('b.svg'));
    assert.ok(!output['a.svg']);
    const removedWorker = nextBuild(watcher);
    await fs.writeFile(path.join(root, 'main.js'), `console.log('no worker');`);
    await removedWorker;
    assert.equal(resources(script()).size, 0);
    assert.doesNotMatch(script(), /GM_getResourceURL/);
    assert.deepEqual(Object.keys(output).sort(), [
      'worker.local.user.js',
      'worker.user.js',
    ]);
  },
);
