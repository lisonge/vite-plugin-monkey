import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parseSync } from 'vite';
import { test } from '../support/fixture.ts';
import { getProgramImportNodes } from '../../src/node/ast/imports.ts';
import { npmCdn } from '../../src/node/index.ts';

test('main globals skip matching ESM resolvers and Worker grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { answer } from 'shared';
      globalThis.read = async () => [answer, (await import('shared')).answer];`,
  });
  const script = await project.buildScript({
    externalGlobals: {
      shared: { name: 'Shared', url: 'https://example.test/global.js' },
    },
    externalImports: {
      shared: {
        resource: true,
        url: {
          local: false,
          resolve: () => {
            throw new Error('Worker-only URL');
          },
        },
      },
    },
  });
  assert.match(script.code, /@require\s+https:\/\/example\.test\/global\.js/);
  assert.doesNotMatch(script.code, /@resource|GM_getResourceText/);
  const context = vm.createContext({ Shared: { answer: 7 } });
  vm.runInContext(script.code, context);
  assert.deepEqual(Array.from(await context.read()), [7, 7]);
});

test('Worker-only imports do not add a matching global to @require', async ({
  project,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker&inline'; globalThis.start = () => new W();`,
    'worker.js': `import { answer } from 'shared'; self.postMessage(answer);`,
  });
  const script = await project.buildScript({
    externalGlobals: {
      shared: { name: 'Shared', url: 'https://example.test/global.js' },
    },
    externalImports: {
      shared: { url: 'https://example.test/module.js', resource: true },
    },
  });
  assert.doesNotMatch(script.code, /@require|global\.js/);
  assert.match(
    script.code,
    /@resource\s+import:shared\s+https:\/\/example\.test\/module\.js/,
  );
});

test.for([undefined, 'none', [], ['GM_getResourceText']] as const)(
  'resource imports declare permissions and validate explicit grants: %j',
  async (grant, { project }) => {
    await project.write({
      'main.js': `globalThis.load = () => import('fixture-lib');`,
      'node_modules/fixture-lib/package.json':
        '{"name":"fixture-lib","version":"1.2.3"}',
    });
    const options = {
      userscript: {
        grant: grant === undefined || grant === 'none' ? grant : [...grant],
      },
      externalImports: {
        'fixture-lib': npmCdn.jsdelivr({
          resource: true,
          path: 'dist/browser.js',
        }),
      },
    };
    if (grant === 'none' || (Array.isArray(grant) && !grant.length)) {
      await assert.rejects(project.buildScript(options), /GM_getResourceText/);
    } else {
      const script = await project.buildScript(options);
      assert.match(
        script.code,
        /@resource\s+import:fixture-lib\s+https:\/\/cdn.jsdelivr.net\/npm\/fixture-lib@1.2.3\/dist\/browser.js/,
      );
      assert.match(script.code, /@grant\s+GM_getResourceText/);
      assert.doesNotMatch(script.code, /import\(["']virtual:monkey-import:/);
    }
  },
);

test.for([
  {},
  { url: './relative.js', resource: true },
  { url: 'https://example.test/module.js', resource: 'true' },
  { url: ['https://example.test/module.js'], resource: true },
  { url: 'https://example.test/module.js', name: 'custom' },
])(
  'invalid external import objects are rejected: %j',
  async (value, { project }) => {
    await project.write({ 'main.js': '' });
    await assert.rejects(
      project.buildScript({ externalImports: { invalid: value as never } }),
      /Invalid|Unknown|absolute HTTP/,
    );
  },
);

test('resource false retains direct native imports without GM permissions', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('remote');`,
  });
  const script = await project.buildScript({
    externalImports: {
      remote: { url: 'https://example.test/module.js', resource: false },
    },
  });
  assert.match(
    script.code,
    /import\(["']https:\/\/example.test\/module.js["']\)/,
  );
  assert.doesNotMatch(script.code, /@resource|@grant|GM_getResourceText/);
});

test.for([false, true, 'terser'] as const)(
  'external imports remain native alongside static and local dynamic imports: minify=%s',
  async (minify, { project }) => {
    if (minify === 'terser') await project.linkDependencies(['terser']);
    await project.write({
      'node_modules/fixture-lib/package.json':
        '{"name":"fixture-lib","version":"1.2.3","type":"module","main":"index.js"}',
      'node_modules/fixture-lib/index.js': 'export const answer = 42;',
      'local.js': 'export const answer = 42;',
      'main.js': `import { answer } from './local.js'; globalThis.answer = answer;
        globalThis.load = () => import('fixture-lib');
        globalThis.again = () => import(\`fixture-lib\`);
        globalThis.local = () => import('./lazy.js');`,
      'lazy.js': `export const load = () => import('fixture-lib');`,
    });
    const url = 'https://example.test/module.js?v=1#part';
    let calls = 0;
    const script = await project.buildScript(
      {
        externalImports: {
          'fixture-lib': {
            resource: false,
            url: {
              local: false,
              resolve: async (context) => {
                assert.equal(context.name, 'fixture-lib');
                assert.equal(context.version, '1.2.3');
                assert.equal(context.resolveName, 'index.js');
                calls++;
                return url;
              },
            },
          },
          unused: {
            url: {
              local: false,
              resolve: () => {
                throw new Error('unused resolver');
              },
            },
          },
        },
      },
      { build: { minify } },
    );
    assert.equal(calls, 1);
    const imports = getProgramImportNodes(
      parseSync('script.js', script.code).program,
    );
    assert.equal(imports.length, 3);
    assert.ok(
      imports.every(
        ({ node, value }) => node.type === 'ImportExpression' && value === url,
      ),
    );
    assert.doesNotMatch(script.code, /@require|@resource|@connect/);
    const context = vm.createContext({});
    vm.runInContext(script.code, context);
    assert.equal(context.answer, 42);
    assert.equal(typeof (await context.local()).load, 'function');
  },
);

test('remote-only imports use the direct wrapper and need no installed package or global', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('not-installed');`,
  });
  const script = await project.buildScript({
    externalImports: {
      'not-installed': {
        url: 'https://example.test/module.js',
        resource: false,
      },
    },
  });
  assert.match(
    script.code,
    /import\(["']https:\/\/example.test\/module.js["']\)/,
  );
  assert.doesNotMatch(
    script.code,
    /Missing module registration|function\*|@require|@resource|@grant/,
  );
});

test('static-only imports resolve native URLs in an async direct wrapper', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { answer } from 'fixture-lib'; globalThis.answer = answer;`,
    'node_modules/fixture-lib/package.json':
      '{"name":"fixture-lib","main":"index.js"}',
    'node_modules/fixture-lib/index.js': 'export const answer = 42;',
  });
  const script = await project.buildScript({
    externalImports: {
      'fixture-lib': {
        url: { local: false, resolve: () => 'https://example.test/static.js' },
        resource: false,
      },
    },
  });
  assert.match(script.code, /async function/);
  assert.match(
    script.code,
    /await import\("https:\/\/example.test\/static.js"\)/,
  );
  assert.doesNotMatch(script.code, /function\*|@require|@resource|@grant/);
});

test('URL resolver results must be absolute HTTP(S) URLs', async ({
  project,
}) => {
  await project.write({
    'main.js': `import('fixture-lib');`,
    'node_modules/fixture-lib/package.json':
      '{"name":"fixture-lib","main":"index.js"}',
    'node_modules/fixture-lib/index.js': '',
  });
  await assert.rejects(
    project.buildScript({
      externalImports: {
        'fixture-lib': {
          url: { local: false, resolve: () => './relative.js' },
        },
      },
    }),
    /absolute HTTP\(S\) URLs/,
  );
});
