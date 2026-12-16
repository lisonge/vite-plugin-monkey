import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { npmCdn } from '../../src/node/index.ts';
import type { MonkeyOptions } from '../../src/node/index.ts';
import { test } from '../support/fixture.ts';

for (const mode of ['global', 'resource', 'imports'] as const) {
  const options = (id: string, cdnPath?: string): Partial<MonkeyOptions> =>
    mode === 'global'
      ? {
          externalGlobals: {
            [id]: npmCdn.jsdelivr({ name: 'Fixture', path: cdnPath }),
          },
        }
      : mode === 'imports'
        ? {
            externalImports: {
              [id]: npmCdn.jsdelivr({ path: cdnPath, resource: false }),
            },
          }
        : {
            externalResources: {
              [id]: npmCdn.jsdelivr({ loader: 'raw', path: cdnPath }),
            },
          };
  const source = (id: string) =>
    mode === 'global'
      ? `import { value } from '${id}'; globalThis.result = value;`
      : mode === 'imports'
        ? `globalThis.load = () => import('${id}');`
        : `import value from '${id}'; globalThis.result = value;`;

  test.for(['browser', 'conditions', 'mainFields'] as const)(
    `${mode} CDN defaults follow Vite %s during the build`,
    async (rule, { project }) => {
      await project.write({
        'node_modules/fixture-lib/package.json': JSON.stringify({
          name: 'fixture-lib',
          version: '1.2.3',
          type: 'module',
          main: './node.js',
          module: './module.js',
          browser: './browser.js',
          ...(rule === 'mainFields'
            ? {}
            : {
                exports: {
                  '.': {
                    special: './special.js',
                    browser: './browser.js',
                    node: './node.js',
                    default: './node.js',
                  },
                },
              }),
        }),
        ...Object.fromEntries(
          ['node', 'module', 'browser', 'special'].map((name) => [
            `node_modules/fixture-lib/${name}.js`,
            `export const value = '${name}';`,
          ]),
        ),
        'main.js': source('fixture-lib'),
      });
      let configCalls = 0;
      let pluginResolves = 0;
      const script = await project.buildScript(options('fixture-lib'), {
        plugins: [
          {
            name: 'configure-resolver',
            config() {
              configCalls++;
              return {
                resolve:
                  rule === 'conditions'
                    ? { conditions: ['special', 'browser'] }
                    : rule === 'mainFields'
                      ? { mainFields: ['module', 'main'] }
                      : {},
              };
            },
            resolveId(id) {
              if (id === 'fixture-lib') pluginResolves++;
            },
          },
        ],
      });
      const expected = {
        browser: 'browser',
        conditions: 'special',
        mainFields: 'module',
      }[rule];
      assert.ok(
        script.code.includes(
          `https://cdn.jsdelivr.net/npm/fixture-lib@1.2.3/${expected}.js`,
        ),
      );
      assert.doesNotMatch(script.code, /fixture-lib@1\.2\.3\/node\.js/);
      assert.equal(configCalls, 1);
      assert.equal(pluginResolves, 0);
      const context = vm.createContext({
        Fixture: { value: 42 },
        GM_getResourceText: () => 42,
      });
      vm.runInContext(script.code, context);
      if (mode === 'imports') assert.equal(typeof context.load, 'function');
      else assert.equal(context.result, 42);
    },
  );

  test(`${mode} explicit CDN paths do not require an exported or installed entry`, async ({
    project,
  }) => {
    await project.write({
      'node_modules/fixture-lib/package.json': JSON.stringify({
        name: 'fixture-lib',
        version: '1.2.3',
        exports: {},
      }),
      'main.js': source('fixture-lib/hooks'),
    });
    const script = await project.buildScript(
      options('fixture-lib/hooks', 'dist/private.js'),
    );
    assert.ok(
      script.code.includes(
        'https://cdn.jsdelivr.net/npm/fixture-lib@1.2.3/dist/private.js',
      ),
    );
  });

  test.for([undefined, 'dist/private.js'])(
    `${mode} CDN aliases use the target npm package identity with path %s`,
    async (cdnPath, { project }) => {
      await project.write({
        'node_modules/@scope/actual/package.json': JSON.stringify({
          name: '@scope/actual',
          version: '2.3.4',
          exports: { './feature': './feature/browser.js' },
        }),
        'node_modules/@scope/actual/feature/package.json': JSON.stringify({
          name: 'wrong-name',
          version: '0.0.1',
        }),
        'node_modules/@scope/actual/feature/browser.js':
          'export const value = 42;',
        'main.js': source('dependency-alias'),
      });
      const script = await project.buildScript(
        options('dependency-alias', cdnPath),
        { resolve: { alias: { 'dependency-alias': '@scope/actual/feature' } } },
      );
      assert.ok(
        script.code.includes(
          `https://cdn.jsdelivr.net/npm/@scope/actual@2.3.4/${cdnPath ?? 'feature/browser.js'}`,
        ),
      );
      assert.doesNotMatch(script.code, /@0\.0\.1|npm\/dependency-alias@/);
    },
  );

  test(`${mode} CDN rejects aliases to local application files`, async ({
    project,
  }) => {
    await project.write({
      'package.json': JSON.stringify({ name: 'application', version: '1.0.0' }),
      'local.js': 'export const value = 42;',
      'main.js': source('dependency-alias'),
    });
    await assert.rejects(
      project.buildScript(options('dependency-alias'), {
        resolve: {
          alias: { 'dependency-alias': path.join(project.root, 'local.js') },
        },
      }),
      /does not resolve to an installed npm package/,
    );
  });
}

test('default CDN paths respect exports instead of falling back to private files', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.0.0',
      exports: { '.': './index.js' },
    }),
    'node_modules/fixture-lib/index.js': '',
    'node_modules/fixture-lib/private.json': '{}',
    'main.js':
      "import value from 'fixture-lib/private.json'; console.log(value);",
  });
  await assert.rejects(
    project.buildScript({
      externalResources: {
        'fixture-lib/private.json': npmCdn.jsdelivr({ loader: 'json' }),
      },
    }),
    /not exported|Missing .*specifier|Package subpath/i,
  );
});

test('custom CDN links resolve explicit paths and validate the ESM URL', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.0.0',
      exports: {},
    }),
    'main.js': "globalThis.load = () => import('fixture-lib');",
  });
  const script = await project.buildScript({
    externalImports: {
      'fixture-lib': {
        resource: false,
        url: {
          path: 'dist/module.js',
          resolve: async ({ name, version, resolveName }) =>
            `https://example.test/${name}@${version}/${resolveName}`,
        },
      },
    },
  });
  assert.ok(
    script.code.includes(
      'https://example.test/fixture-lib@1.0.0/dist/module.js',
    ),
  );
  await assert.rejects(
    project.buildScript({
      externalImports: {
        'fixture-lib': {
          url: {
            path: 'remote.js',
            local: false,
            resolve: () => './relative.js',
          },
        },
      },
    }),
    /absolute HTTP/,
  );
});

test('expanded CDN globals retain explicit paths alongside links using the package entry', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': JSON.stringify({
      name: 'fixture-lib',
      version: '1.0.0',
      exports: { '.': { browser: './browser.js', default: './node.js' } },
    }),
    'node_modules/fixture-lib/browser.js': 'export const value = 42;',
    'node_modules/fixture-lib/node.js': 'export const value = 0;',
    'main.js':
      "import { value } from 'fixture-lib'; globalThis.result = value;",
  });
  const global = npmCdn.jsdelivr({
    name: 'Fixture',
    path: 'private/global.js',
  });
  const script = await project.buildScript({
    externalGlobals: {
      'fixture-lib': {
        ...global,
        url: [
          global.url,
          {
            resolve: ({ name, version, resolveName }) =>
              `https://example.test/${name}@${version}/${resolveName}`,
          },
        ],
      },
      'unused-global': npmCdn.jsdelivr({ name: 'Unused' }),
    },
    externalResources: {
      unused: npmCdn.jsdelivr({ loader: 'raw' }),
    },
  });
  assert.ok(
    script.code.includes(
      'https://cdn.jsdelivr.net/npm/fixture-lib@1.0.0/private/global.js',
    ),
  );
  assert.ok(
    script.code.includes('https://example.test/fixture-lib@1.0.0/browser.js'),
  );
  assert.doesNotMatch(
    script.code,
    /@require[^\n]*unused|@resource[^\n]*unused/,
  );
});
