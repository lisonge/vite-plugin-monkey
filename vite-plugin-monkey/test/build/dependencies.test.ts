import assert from 'node:assert/strict';
import vm from 'node:vm';
import { npmCdn } from '../../src/node/index.ts';
import type { PackageContext } from '../../src/node/types.ts';
import { test } from '../support/fixture.ts';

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
        [`${name}/hooks`]: npmCdn.jsdelivr({
          global: 'preactHooks',
          path: 'hooks/dist/hooks.umd.js',
        }),
      },
      externalResources: {
        [`${name}/hooks/data.json?raw`]: npmCdn.unpkg({
          loader: 'json',
        }),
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
        assert.equal(resource, `${name}/hooks/data.json?raw`);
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
        'fixture-data': npmCdn.jsdelivrFastly({
          loader: 'raw',
          path: cdnPath,
        }),
      },
    });
    const context = vm.createContext({
      GM_getResourceText: (name: string) => {
        assert.equal(name, 'fixture-data');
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
        urls: [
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
        urls: ['https://example.test/external.js'],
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
        urls: ['https://example.test/library.js'],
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
      if (name === 'remote-text') return 'remote text';
      assert.equal(name, 'remote-data.json');
      return '7';
    },
    done: completed.resolve,
  });
  assert.deepEqual(Array.from(await completed.promise), [42, 'remote text', 7]);
  assert.match(script.code, /@require\s+https:\/\/example.test\/library.js/);
  assert.match(
    script.code,
    /@resource\s+remote-text\s+https:\/\/example.test\/text.txt/,
  );
  assert.match(
    script.code,
    /@resource\s+remote-data.json\s+https:\/\/example.test\/data.json/,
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
        urls: [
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
    /@resource\s+fixture-lib\/data.json\s+https:\/\/example.test\/fixture-lib@1.2.3\/data.json/,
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
