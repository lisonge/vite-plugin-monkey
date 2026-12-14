import assert from 'node:assert/strict';
import vm from 'node:vm';
import { npmCdn } from '../../src/node/index.ts';
import type { PackageContext } from '../../src/node/types.ts';
import { test } from '../support/fixture.ts';

test('resource re-exports use only the mapped default export', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "import { data, ns } from './barrel.js'; globalThis.result = [data, Object.keys(ns)];",
    'barrel.js':
      "export { default as data } from 'pkg'; export * as ns from 'pkg';",
    'node_modules/pkg/package.json': '{"name":"pkg","main":"index.js"}',
    'node_modules/pkg/index.js': 'export default "local";',
  });
  const script = await project.buildScript({
    externalResources: {
      pkg: { loader: 'raw', url: 'https://example.test/data' },
    },
  });
  const sandbox = vm.createContext({ GM_getResourceText: () => 'remote' });
  vm.runInContext(script.code, sandbox);
  assert.equal(sandbox.result[0], 'remote');
  assert.deepEqual(Array.from(sandbox.result[1]), ['default']);
  assert.match(script.code, /@resource\s+resource:pkg\s/);
});

test('static and dynamic imports resolve the same resource URL once per build', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "import data from 'pkg'; globalThis.result = data; globalThis.load = () => import('pkg');",
    'node_modules/pkg/package.json':
      '{"name":"pkg","version":"1.0.0","main":"index.js"}',
    'node_modules/pkg/index.js': 'export default 1;',
  });
  let calls = 0;
  const script = await project.buildScript({
    externalResources: {
      pkg: { loader: 'raw', url: () => 'https://example.test/' + ++calls },
    },
  });
  assert.equal(calls, 1);
  assert.match(
    script.code,
    /@resource\s+resource:pkg\s+https:\/\/example.test\/1/,
  );
});

test.for(['cdn', 'path', 'literal', 'resolver'] as const)(
  'extensionless resource imports infer loaders and file MIME: %s',
  async (mode, { project }) => {
    await project.write({
      'node_modules/@fixture/core/package.json': JSON.stringify({
        name: '@fixture/core',
        version: '1.2.3',
        type: 'module',
        exports: {
          '.': './dist/core.js',
          './wasm': './dist/core.wasm',
          './text': './dist/text.txt',
        },
      }),
      'node_modules/@fixture/core/dist/core.js': 'export default 42;',
      'node_modules/@fixture/core/dist/core.wasm': 'wasm',
      'node_modules/@fixture/core/dist/text.txt': 'text',
      'main.js': `import coreURL from '@fixture/core?url';
        import text from '@fixture/core/text?raw';
        globalThis.result = Promise.all([import('@fixture/core/wasm?url'), import('@fixture/core/wasm?url')])
          .then(([a, b]) => [coreURL, a.default, text, a === b]);`,
    });
    const url = (extension: string) =>
      mode === 'cdn'
        ? npmCdn.jsdelivr()
        : mode === 'path'
          ? npmCdn.unpkg({ path: 'private/remote.' + extension })
          : mode === 'literal'
            ? `https://example.test/file.${extension}?v=1#fragment`
            : () => 'https://example.test/opaque';
    const script = await project.buildScript({
      externalResources: {
        '@fixture/core?url': { url: url('js') },
        '@fixture/core/wasm?url': { url: url('wasm') },
        '@fixture/core/text?raw': { url: url('txt') },
      },
    });
    const calls: string[] = [];
    const context = vm.createContext({
      GM_getResourceURL(name: string, blob: boolean) {
        assert.equal(blob, false);
        calls.push(name);
        return 'data:application;base64,TEST';
      },
      GM_getResourceText: () => 'resource text',
    });
    vm.runInContext(script.code, context);
    assert.deepEqual(Array.from(await context.result), [
      'data:text/javascript;base64,TEST',
      'data:application/wasm;base64,TEST',
      'resource text',
      true,
    ]);
    assert.deepEqual(calls, [
      'resource:@fixture/core?url',
      'resource:@fixture/core/wasm?url',
    ]);
    if (mode === 'cdn')
      assert.ok(
        script.code.includes(
          'https://cdn.jsdelivr.net/npm/@fixture/core@1.2.3/dist/core.wasm',
        ),
      );
    if (mode === 'path')
      assert.ok(
        script.code.includes(
          'https://unpkg.com/@fixture/core@1.2.3/private/remote.js',
        ),
      );
  },
);

test('resource URL MIME follows the selected file before the import name', async ({
  project,
}) => {
  await project.write({
    'main.js': `import url from 'renamed.txt?url'; globalThis.result = url;`,
  });
  const script = await project.buildScript({
    externalResources: {
      'renamed.txt?url': { url: 'https://example.test/module.js?version=1' },
    },
  });
  const context = vm.createContext({
    GM_getResourceURL: () => 'data:application;base64,TEST',
  });
  vm.runInContext(script.code, context);
  assert.equal(context.result, 'data:text/javascript;base64,TEST');
});

test.for(['string', 'resolver', 'array', 'empty'] as const)(
  'global url supports %s and preserves require order',
  async (mode, { project }) => {
    await project.write({
      'main.js': `import { answer } from 'fixture-lib'; globalThis.answer = answer;`,
      'node_modules/fixture-lib/package.json':
        '{"name":"fixture-lib","version":"1.2.3","main":"index.js"}',
      'node_modules/fixture-lib/index.js': '',
    });
    const cdn = npmCdn.jsdelivr({ path: 'dist/global.js' });
    const first = 'https://example.test/first.js';
    const last = 'https://example.test/last.js';
    const cdnUrl =
      'https://cdn.jsdelivr.net/npm/fixture-lib@1.2.3/dist/global.js';
    const manual = 'https://example.test/manual.js';
    const url =
      mode === 'string'
        ? first
        : mode === 'resolver'
          ? cdn
          : mode === 'array'
            ? [first, cdn, async () => last]
            : [];
    const script = await project.buildScript({
      userscript: { require: manual },
      externalGlobals: { 'fixture-lib': { global: 'Fixture', url } },
    });
    const requires = [...script.code.matchAll(/^\/\/ @require\s+(\S+)/gm)].map(
      ([, value]) => value,
    );
    assert.deepEqual(requires, [
      manual,
      ...(mode === 'string'
        ? [first]
        : mode === 'resolver'
          ? [cdnUrl]
          : mode === 'array'
            ? [first, cdnUrl, last]
            : []),
    ]);
    const context = vm.createContext({ Fixture: { answer: 42 } });
    vm.runInContext(script.code, context);
    assert.equal(context.answer, 42);
  },
);

test.for(['preact', '@scope/preact'])(
  'CDN submodules use the root package identity for globals and resources: %s',
  async (name, { project }) => {
    await project.write({
      [`node_modules/${name}/package.json`]: JSON.stringify({
        name,
        version: '10.29.1',
        type: 'module',
        exports: {
          './hooks': './hooks/index.js',
          './hooks/data.json': './hooks/data.json',
        },
      }),
      [`node_modules/${name}/hooks/package.json`]: JSON.stringify({
        name: `${name}/hooks`,
        version: '0.1.0',
        type: 'module',
      }),
      [`node_modules/${name}/hooks/index.js`]:
        'export const useState = () => 0;',
      [`node_modules/${name}/hooks/data.json`]: '{"value":0}',
      'main.js': `import { useState } from '${name}/hooks'; import data from '${name}/hooks/data.json?raw'; globalThis.result = [useState(), data.value];`,
    });
    const script = await project.buildScript({
      externalGlobals: {
        [`${name}/hooks`]: {
          global: 'preactHooks',
          url: npmCdn.jsdelivr({ path: 'hooks/dist/hooks.umd.js' }),
        },
      },
      externalResources: {
        [`${name}/hooks/data.json?raw`]: {
          loader: 'json',
          url: npmCdn.unpkg(),
        },
      },
    });
    assert.ok(
      script.code.includes(
        `https://cdn.jsdelivr.net/npm/${name}@10.29.1/hooks/dist/hooks.umd.js`,
      ),
    );
    assert.ok(
      script.code.includes(`https://unpkg.com/${name}@10.29.1/hooks/data.json`),
    );
    assert.doesNotMatch(script.code, /@0\.1\.0/);
    const context = vm.createContext({
      preactHooks: { useState: () => 42 },
      GM_getResourceText(resource: string) {
        assert.equal(resource, `resource:${name}/hooks/data.json?raw`);
        return '{"value":7}';
      },
    });
    vm.runInContext(script.code, context);
    assert.deepEqual(Array.from(context.result), [42, 7]);
  },
);

test.for([undefined, 'private/data.bin'])(
  'CDN resources support dynamic imports with path %s',
  async (cdnPath, { project }) => {
    await project.write({
      'node_modules/fixture-data/package.json': JSON.stringify({
        name: 'fixture-data',
        version: '2.3.4',
        main: 'data.bin',
      }),
      'node_modules/fixture-data/data.bin': 'data',
      'main.js': `globalThis.result = import('fixture-data').then(({ default: value }) => value);`,
    });
    const script = await project.buildScript({
      externalResources: {
        'fixture-data': {
          loader: 'raw',
          url: npmCdn.jsdelivrFastly({ path: cdnPath }),
        },
      },
    });
    const context = vm.createContext({
      GM_getResourceText: (name: string) => {
        assert.equal(name, 'resource:fixture-data');
        return 'loaded';
      },
    });
    vm.runInContext(script.code, context);
    assert.equal(await context.result, 'loaded');
    assert.ok(
      script.code.includes(
        `https://fastly.jsdelivr.net/npm/fixture-data@2.3.4/${cdnPath ?? 'data.bin'}`,
      ),
    );
    assert.match(script.code, /@grant\s+GM_getResourceText/);
  },
);

test.for(['__proto__', 'constructor', 'toString'])(
  'resource dictionary safely stores %s after dependency collection',
  async (name, { project }) => {
    await project.write({
      'main.js': "import text from 'remote-text'; globalThis.result = text;",
    });
    const result = await project.buildScript({
      externalResources: {
        'remote-text': {
          name,
          url: 'https://example.test/text',
          loader: 'raw',
        },
      },
    });
    assert.ok(result.code.includes(name));
    const context = vm.createContext({
      GM_getResourceText: (resource: string) => {
        assert.equal(resource, name);
        return 'value';
      },
    });
    vm.runInContext(result.code, context);
    assert.equal(context.result, 'value');
    await assert.rejects(
      project.buildScript({
        userscript: {
          resource: Object.fromEntries([[name, 'https://example.test/other']]),
        },
        externalResources: {
          'remote-text': {
            name,
            url: 'https://example.test/text',
            loader: 'raw',
          },
        },
      }),
      /Conflicting resource/,
    );
  },
);

test('unused global dependencies never resolve packages or run URL callbacks', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.answer = 42;' });
  const script = await project.buildScript({
    externalGlobals: {
      'missing-unused-library': {
        global: 'Unused',
        url: [
          () => {
            throw new Error('must not run');
          },
        ],
      },
    },
  });
  assert.doesNotMatch(script.code, /@require/);
});

test('external module namespaces preserve defaults without mutating values', async ({
  project,
}) => {
  await project.write({
    'main.js': `import('external-library').then(globalThis.done);`,
  });
  const script = await project.buildScript({
    externalGlobals: {
      'external-library': {
        global: 'External',
        url: ['https://example.test/external.js'],
      },
    },
  });
  for (const value of [
    42,
    null,
    Object.freeze({ answer: 42 }),
    { answer: 42 },
    { default: 7 },
    Object.freeze(function answer() {
      return 42;
    }),
  ]) {
    const before = value == null ? [] : Reflect.ownKeys(Object(value));
    const completed = Promise.withResolvers<{ default: unknown }>();
    const warnings: unknown[] = [];
    const context = vm.createContext({
      URL,
      External: value,
      done: completed.resolve,
      console: { warn: (...args: unknown[]) => warnings.push(args) },
    });
    context.self = context;
    vm.runInContext(script.code, context);
    const namespace = await completed.promise;
    assert.equal(
      namespace.default,
      value && typeof value === 'object' && 'default' in value
        ? value.default
        : value,
    );
    assert.deepEqual(
      value == null ? [] : Reflect.ownKeys(Object(value)),
      before,
    );
    assert.deepEqual(warnings, []);
  }
});

test('fixed URLs support globals and built-in resources without local packages', async ({
  project,
}) => {
  await project.write({
    'main.js': `
      import { answer } from 'remote-library';
      import text from 'remote-text';
      const data = await import('remote-data.json');
      globalThis.done([answer(), text, data.default]);
    `,
  });
  const script = await project.buildScript({
    externalGlobals: {
      'remote-library': {
        global: 'RemoteLibrary',
        url: ['https://example.test/library.js'],
      },
    },
    externalResources: {
      'remote-text': {
        url: 'https://example.test/text.txt',
        loader: 'raw',
      },
      'remote-data.json': {
        url: 'https://example.test/data.json',
        loader: 'json',
      },
    },
  });
  const completed = Promise.withResolvers<unknown[]>();
  vm.runInNewContext(script.code, {
    RemoteLibrary: { answer: () => 42 },
    GM_getResourceText: (name: string) => {
      if (name === 'resource:remote-text') return 'remote text';
      assert.equal(name, 'resource:remote-data.json');
      return '7';
    },
    done: completed.resolve,
  });
  assert.deepEqual(Array.from(await completed.promise), [42, 'remote text', 7]);
  assert.match(script.code, /@require\s+https:\/\/example.test\/library.js/);
  assert.match(
    script.code,
    /@resource\s+resource:remote-text\s+https:\/\/example.test\/text.txt/,
  );
  assert.match(
    script.code,
    /@resource\s+resource:remote-data.json\s+https:\/\/example.test\/data.json/,
  );
});

test('URL callbacks retain package metadata for globals and built-in resources', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.2.3',
      main: 'index.js',
    }),
    'node_modules/fixture-lib/index.js': '',
    'node_modules/fixture-lib/data.json': '{}',
    'main.js': `import { answer } from 'fixture-lib'; import data from 'fixture-lib/data.json'; globalThis.result = [answer(), data];`,
  });
  const globalContexts: PackageContext[] = [];
  const resourceContexts: PackageContext[] = [];
  const script = await project.buildScript({
    externalGlobals: {
      'fixture-lib': {
        global: 'FixtureLib',
        url: [
          'https://example.test/setup.js',
          (pkg) => {
            globalContexts.push(pkg);
            return `https://example.test/${pkg.name}@${pkg.version}/${pkg.resolveName}`;
          },
          async (pkg) => {
            globalContexts.push(pkg);
            return `https://example.test/${pkg.name}@${pkg.version}/extra.js`;
          },
        ],
      },
    },
    externalResources: {
      'fixture-lib/data.json': {
        loader: 'json',
        url: async (pkg) => {
          resourceContexts.push(pkg);
          return `https://example.test/${pkg.name}@${pkg.version}/${pkg.resolveName}`;
        },
      },
    },
  });
  const globalContext = {
    name: 'fixture-lib',
    version: '1.2.3',
    importName: 'fixture-lib',
    resolveName: 'index.js',
  };
  assert.deepEqual(globalContexts, [globalContext, globalContext]);
  assert.equal(globalContexts[0], globalContexts[1]);
  assert.deepEqual(resourceContexts, [
    {
      ...globalContext,
      importName: 'fixture-lib/data.json',
      resolveName: 'data.json',
    },
  ]);
  const context = vm.createContext({
    FixtureLib: { answer: () => 42 },
    GM_getResourceText: () => '7',
  });
  vm.runInContext(script.code, context);
  assert.deepEqual(Array.from(context.result), [42, 7]);
  assert.match(
    script.code,
    /@require\s+https:\/\/example.test\/fixture-lib@1.2.3\/index.js/,
  );
  assert.match(
    script.code,
    /@resource\s+resource:fixture-lib\/data.json\s+https:\/\/example.test\/fixture-lib@1.2.3\/data.json/,
  );
});

test.for([
  ['remote.css?inline&url&raw', 'raw', 'text'],
  ['remote.svg?url&raw', 'url', 'data:image/svg+xml;base64,AA=='],
  ['remote.svg?inline&raw', 'url', 'data:image/svg+xml;base64,AA=='],
  ['remote.json?raw', 'raw', 'text'],
  ['remote.svg?url', 'raw', 'text'],
] as const)(
  'explicit resource loaders determine the value for %s',
  async ([name, loader, expected], { project }) => {
    await project.write({
      'main.js':
        'import value from ' +
        JSON.stringify(name) +
        '; globalThis.result = value; globalThis.lazy = () => import(' +
        JSON.stringify(name) +
        ');',
    });
    const script = await project.buildScript({
      externalResources: {
        [name]: {
          url: 'https://example.test/resource',
          loader,
        },
      },
    });
    const context = vm.createContext({
      GM_getResourceText: () => 'text',
      GM_getResourceURL: () => 'data:application;base64,AA==',
    });
    vm.runInContext(script.code, context);
    assert.equal(context.result, expected);
    const first = context.lazy();
    assert.equal(context.lazy(), first);
    assert.equal((await first).default, expected);
  },
);
