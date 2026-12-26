import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { test } from '../support/fixture.ts';
import type { MonkeyOptions } from '../../src/node/index.ts';
import { createContext, renderMetadata } from '../support/metadata.ts';
import { normalizeConfig } from '../../src/node/config/resolve.ts';

test('externalImports rejects bare URLs and resolvers', async ({ project }) => {
  const url = 'https://example.test/module.js';
  for (const fixture of [url, () => url]) {
    await assert.rejects(
      createContext(
        { entry: 'main.js', externalImports: { fixture: fixture as never } },
        project.root,
      ),
      /externalImports\.fixture must be an object/,
    );
  }
});

test.for([
  './module.js',
  '//example.test/module.js',
  'file:///module.js',
  'https://',
  '',
  42,
])('rejects invalid external import URL %j', async (url, { project }) => {
  await assert.rejects(
    createContext(
      {
        entry: 'main.js',
        externalImports: { fixture: { url } },
      } as MonkeyOptions,
      project.root,
    ),
    /external import|externalImports/,
  );
});

test('externalImports rejects duplicate entries in externalResources', async ({
  project,
}) => {
  const url = 'https://example.test/module.js';
  await assert.rejects(
    createContext(
      {
        entry: 'main.js',
        externalImports: { fixture: { url } },
        externalResources: { fixture: { url, loader: 'raw' } },
      },
      project.root,
    ),
    /cannot appear in both externalImports and externalResources/,
  );
});

test('configuration is cloned and frozen while build state is instance-local', async ({
  project,
}) => {
  const { root } = project;
  const input: MonkeyOptions = {
    entry: 'main.js',
    userscript: {
      name: { '': 'Fixture' },
      match: [/https:\/\/example.test\/.*/],
      resource: { z: 'https://example.test/z', a: 'https://example.test/a' },
      antifeature: [{ type: 'tracking' }, { type: 'ads' }],
      $extra: [['custom', ['first', 'second']]],
    },
  };
  const first = await createContext(input, root),
    second = await createContext(input, root);
  assert.equal(first.config.assetPublicPath, undefined);
  assert.equal(first.config.devNamePrefix, '[dev] ');
  assert.equal(first.config.metaFile, undefined);
  assert.match(first.config.cssInject, /GM_addStyle/);
  assert.equal(Object.isFrozen(first.config.userscript.name), true);
  assert.equal(
    Object.isFrozen(
      (input.userscript as import('../../src/node/types.ts').Userscript).name,
    ),
    false,
  );
  first.state.requireUrls.push('https://example.test/a.js');
  assert.deepEqual(second.state.requireUrls, []);
  const beforeFormatting = structuredClone(first.config.userscript);
  await renderMetadata(first, new Set(), 'serve');
  assert.deepEqual(first.config.userscript, beforeFormatting);
  assert.match(
    await renderMetadata(second, new Set(), 'build'),
    /@name\s+Fixture/,
  );
});

test('flat options preserve output naming, disabled metadata and development prefixes', async ({
  project,
}) => {
  for (const [metaFile, expected] of [
    [undefined, undefined],
    [false, undefined],
    [true, 'nested/test.meta.js'],
    ['metadata.js', 'metadata.js'],
    [(file: string) => `meta/${file}`, 'meta/nested/test.user.js'],
  ] as const) {
    const context = await createContext(
      {
        entry: 'main.js',
        scriptFile: 'nested/test.user.js',
        metaFile,
        devNamePrefix: '',
        cssInject: '() => {}',
        userscript: { name: 'Example' },
      },
      project.root,
    );
    assert.equal(context.config.scriptFile, 'nested/test.user.js');
    assert.equal(context.config.metaFile, expected);
    assert.equal(context.config.cssInject, '() => {}');
    assert.match(
      await renderMetadata(context, new Set(), 'serve'),
      /@name\s+Example\n/,
    );
  }
  const prefixed = await createContext(
    {
      entry: 'main.js',
      devNamePrefix: 'Test: ',
      userscript: { name: 'Example' },
    },
    project.root,
  );
  assert.match(
    await renderMetadata(prefixed, new Set(), 'serve'),
    /@name\s+Test: Example/,
  );
  assert.match(
    await renderMetadata(prefixed, new Set(), 'build'),
    /@name\s+Example\n/,
  );
});

test('metaFile receives the script filename inferred from the package name', async ({
  project,
}) => {
  await project.write({ 'package.json': '{"name":"@foo/bar"}' });
  const { config } = await createContext(
    {
      entry: 'main.js',
      metaFile: (file) => file.replace(/\.user\.js$/, '.update.js'),
    },
    project.root,
  );
  assert.equal(config.scriptFile, 'foo-bar.user.js');
  assert.equal(config.metaFile, 'foo-bar.update.js');
});

test('watch installer names use the resolved script filename', async ({
  project,
}) => {
  await project.write({ 'package.json': '{"name":"@foo/bar"}' });
  const input = { entry: 'main.js' };
  const defaults = await normalizeConfig(input, project.root, true);
  assert.equal(defaults.localFile, 'foo-bar.local.user.js');
  const custom = await normalizeConfig(
    {
      ...input,
      localFile: (file) => `install/${file}`,
    },
    project.root,
    true,
  );
  assert.equal(custom.localFile, 'install/foo-bar.user.js');
});

test.for([
  '',
  42,
  '../outside.user.js',
  path.resolve('outside.user.js'),
  'test.user.js',
  'test.meta.js',
  () => '',
  () => false,
  () => '../outside.user.js',
  (file: string) => file,
])(
  'watch rejects invalid or conflicting localFile %s',
  async (localFile, { project }) => {
    await assert.rejects(
      normalizeConfig(
        {
          entry: 'main.js',
          scriptFile: 'test.user.js',
          metaFile: true,
          localFile: localFile as never,
        },
        project.root,
        true,
      ),
      /localFile|inside outDir/,
    );
  },
);

test.for(['', false, undefined, 42])(
  'rejects invalid metaFile callback result %j',
  async (result, { project }) => {
    await assert.rejects(
      createContext(
        { entry: 'main.js', metaFile: () => result as never },
        project.root,
      ),
      /metaFile must return a non-empty string/,
    );
  },
);

test.for([
  { devNamePrefix: true },
  { transformMetadata: 'invalid' },
  { scriptFile: '' },
  { scriptFile: 1 },
  { scriptFile: '../outside.user.js' },
  { metaFile: '../outside.meta.js' },
  { metaFile: '' },
  { metaFile: 1 },
  { scriptFile: 'same.js', metaFile: 'same.js' },
  { metaFile: () => '../outside.meta.js' },
  { metaFile: (file: string) => file },
])('flat options reject invalid values: %j', async (options, { project }) => {
  await assert.rejects(
    createContext(
      { entry: 'main.js', ...options } as unknown as MonkeyOptions,
      project.root,
    ),
  );
});

test('serializes regular and async CSS methods as standalone functions', async ({
  project,
}) => {
  const key = 'inject';
  for (const cssInject of [
    {
      cssInject(css: string) {
        console.log(css);
      },
    }.cssInject,
    {
      async [key](css: string) {
        console.log(await Promise.resolve(css));
      },
    }[key],
  ]) {
    const { config } = await createContext(
      { entry: 'main.js', cssInject },
      project.root,
    );
    const calls: string[] = [];
    await vm.runInNewContext(`(${config.cssInject})("body {}")`, {
      console: { log: (css: string) => calls.push(css) },
    });
    assert.deepEqual(calls, ['body {}']);
  }
});

test('rejects cssInject methods using super, generators and bound functions', async ({
  project,
}) => {
  const methods = {
    inject() {
      super.toString();
    },
    *generate(css: string) {
      yield css;
    },
  };
  for (const cssInject of [
    methods.inject,
    methods.generate,
    console.log.bind(console),
  ]) {
    await assert.rejects(
      normalizeConfig({ entry: 'main.js', cssInject }, project.root),
      /Invalid cssInject/,
    );
  }
});

test.for([
  'auto',
  'gm',
  'dom',
  false,
  null,
  '',
  'css => {',
  'cssInject(css) { console.log(css) }',
  'function* (css) { yield css }',
  'const inject = css => {}',
  '42',
  '{}',
])('rejects invalid cssInject %j', async (cssInject, { project }) => {
  await assert.rejects(
    createContext(
      { entry: 'main.js', cssInject } as MonkeyOptions,
      project.root,
    ),
    /Invalid cssInject/,
  );
});

test.for([
  'grants',
  'permissions',
  'grant',
  'externals',
  'dependencies',
  'styles',
  'hooks',
  'metadata',
  'build',
  'server',
  'serve',
  'format',
  'align',
  'generate',
  'clientAlias',
  'styleImport',
  'dev',
  'output',
  'assets',
  'css',
])('rejects unknown option %s', async (key, { project }) => {
  const { root } = project;
  await assert.rejects(
    createContext({ entry: 'main.js', [key]: {} } as MonkeyOptions, root),
    { message: `[plugin-monkey] Unknown options.${key}` },
  );
});

test('validates userscript objects before metadata generation', async ({
  project,
}) => {
  const objectError = '[plugin-monkey] userscript must be an object';
  for (const [userscript, message] of [
    [() => ({}), objectError],
    [async () => ({}), objectError],
    [null, objectError],
    [[], objectError],
    [42, objectError],
    ['invalid', objectError],
    [{ unknown: 'value' }, '[plugin-monkey] Unknown userscript.unknown'],
    [
      { $extra: { grant: 'GM_getValue' } },
      '[plugin-monkey] $extra cannot set grant; use userscript.grant',
    ],
    [
      { $extra: [['grant', ['GM_getValue']]] },
      '[plugin-monkey] $extra cannot set grant; use userscript.grant',
    ],
    [
      { unwrap: true, 'top-level-await': true },
      '[plugin-monkey] userscript.top-level-await cannot be combined with unwrap',
    ],
  ] as const) {
    const input = { entry: 'main.js', userscript } as unknown as MonkeyOptions;
    await assert.rejects(createContext(input, project.root), { message });
  }
});

test.for([null, true])(
  'rejects a global dependency without a string name: %j',
  async (name, { project }) => {
    await assert.rejects(
      createContext(
        {
          entry: 'main.js',
          externalGlobals: { remote: { name, url: [] } },
        } as unknown as MonkeyOptions,
        project.root,
      ),
      { message: '[plugin-monkey] Invalid external global remote' },
    );
  },
);

test('none and explicit permissions override detected APIs', async ({
  project,
}) => {
  const { root } = project;
  const none = await createContext(
    { entry: 'main.js', userscript: { grant: 'none' } },
    root,
  );
  const noneCode = await renderMetadata(
    none,
    new Set(['GM_getValue']),
    'build',
  );
  assert.match(noneCode, /@grant\s+none/);
  assert.doesNotMatch(noneCode, /GM_getValue/);
  const explicit = await createContext(
    {
      entry: 'main.js',
      userscript: { grant: ['GM_getValue'] },
    },
    root,
  );
  const code = await renderMetadata(
    explicit,
    new Set(['GM_setValue']),
    'build',
  );
  assert.match(code, /@grant\s+GM_getValue/);
  assert.doesNotMatch(code, /GM_setValue/);
});

test('rejects expression globals, invalid resource mode and obsolete nested options', async ({
  project,
}) => {
  const { root } = project;
  for (const input of [
    {
      externalGlobals: {
        vue: { name: 'window.Vue || {}', url: [] },
      },
    },
    { assets: { mode: 'resource' } },
    { autoImportGmApi: 'true' },
    { dev: { mountGmApi: true } },
  ])
    await assert.rejects(
      createContext({ entry: 'main.js', ...input } as MonkeyOptions, root),
    );
});

test('grant omission detects in production and grants all in development', async ({
  project,
}) => {
  const context = await createContext({ entry: 'main.js' }, project.root);
  const build = await renderMetadata(
    context,
    new Set(['GM_getValue']),
    'build',
  );
  assert.match(build, /@grant\s+GM_getValue/);
  assert.doesNotMatch(build, /GM_setValue/);
  assert.match(
    await renderMetadata(context, new Set(), 'serve'),
    /@grant\s+GM_setValue/,
  );
  for (const grant of ['none', [], ['GM.getValue']] as const) {
    const c = await createContext(
      {
        entry: 'main.js',
        userscript: { grant: typeof grant === 'string' ? grant : [...grant] },
      },
      project.root,
    );
    const grants = async (mode: 'serve' | 'build') =>
      (await renderMetadata(c, new Set(), mode))
        .split('\n')
        .filter((line) => line.includes('@grant'));
    assert.deepEqual(await grants('serve'), await grants('build'));
    if (Array.isArray(grant) && !grant.length)
      assert.deepEqual(await grants('build'), []);
  }
});

test('grant callbacks distinguish empty lists from none even with detected APIs', async ({
  project,
}) => {
  const context = await createContext(
    {
      entry: 'main.js',
      userscript: {
        grant(grants) {
          grants.length = 0;
          return 'none';
        },
      },
    },
    project.root,
  );
  for (const mode of ['build', 'serve'] as const)
    assert.match(
      await renderMetadata(context, new Set(), mode),
      /@grant\s+none/,
    );
  assert.match(
    await renderMetadata(context, new Set(['GM_getValue']), 'build'),
    /@grant\s+none/,
  );
  const empty = await createContext(
    { entry: 'main.js', userscript: { grant: () => [] } },
    project.root,
  );
  assert.doesNotMatch(
    await renderMetadata(empty, new Set(['GM_getValue']), 'build'),
    /@grant/,
  );
});

test('grant callbacks must return a valid synchronous result', async ({
  project,
}) => {
  for (const value of [
    undefined,
    null,
    'GM_getValue',
    ['none'],
    ['invalid'],
    Promise.resolve([]),
  ]) {
    const context = await createContext(
      {
        entry: 'main.js',
        userscript: { grant: () => value as never },
      },
      project.root,
    );
    await assert.rejects(
      renderMetadata(context, new Set(), 'build'),
      /userscript.grant callback must synchronously return/,
    );
  }
});

test('rejects obsolete dev overrides and invalid grant values', async ({
  project,
}) => {
  for (const dev of [{ permissions: {} }, { grant: [] }])
    await assert.rejects(
      createContext(
        { entry: 'main.js', dev } as unknown as MonkeyOptions,
        project.root,
      ),
      /Unknown options.dev/,
    );
  for (const grant of [
    null,
    '*',
    'GM_getValue',
    ['none'],
    ['*'],
    ['invalid'],
    { mode: 'detect' },
    42,
  ])
    await assert.rejects(
      createContext(
        { entry: 'main.js', userscript: { grant } } as unknown as MonkeyOptions,
        project.root,
      ),
      /userscript.grant/,
    );
});

test('assetPublicPath selects resource output and rejects invalid values', async ({
  project,
}) => {
  for (const options of [{}, { assetPublicPath: undefined }]) {
    const context = await createContext(
      { entry: 'main.js', ...options },
      project.root,
    );
    assert.equal(context.config.assetPublicPath, undefined);
  }
  const context = await createContext(
    {
      entry: 'main.js',
      assetPublicPath: 'https://example.test/releases',
    },
    project.root,
  );
  assert.equal(
    context.config.assetPublicPath,
    'https://example.test/releases/',
  );
  for (const assetPublicPath of [
    null,
    42,
    '',
    '/relative',
    'ftp://example.test/',
    'https://user:pass@example.test/',
    'https://example.test/?query',
    'https://example.test/#fragment',
  ])
    await assert.rejects(
      createContext(
        { entry: 'main.js', assetPublicPath } as unknown as MonkeyOptions,
        project.root,
      ),
    );
  await assert.rejects(
    createContext(
      {
        entry: 'main.js',
        dev: { install: { open: true } },
      } as unknown as MonkeyOptions,
      project.root,
    ),
    /Unknown options.dev/,
  );
});

test('resource loaders accept built-in names only', async ({ project }) => {
  const input = (loader: unknown) =>
    ({
      entry: 'main.js',
      externalResources: {
        remote: { url: 'https://example.test/file', loader },
      },
    }) as MonkeyOptions;
  for (const loader of [undefined, 'css', 'json', 'raw', 'url'])
    await createContext(input(loader), project.root);
  for (const loader of [
    null,
    [],
    '',
    'text',
    {},
    { entry: './loader.ts' },
    { entry: '' },
    { entry: 42 },
    { kind: 'builtin', name: 'raw' },
    { kind: 'module', entry: './loader.ts' },
  ])
    await assert.rejects(createContext(input(loader), project.root));
});

test('resource loaders prefer explicit options and queries before file resolution', async ({
  project,
}) => {
  const resources = {
    'core?url': { url: 'https://example.test/core.css' },
    'text?other&raw': { url: 'https://example.test/data.json' },
    icon: { url: 'https://example.test/icon.svg' },
    'data?raw': {
      url: 'https://example.test/data.json',
      loader: 'json' as const,
    },
    'ambiguous?url&raw': {
      url: 'https://example.test/file',
      loader: 'raw' as const,
    },
  };
  const context = await createContext(
    { entry: 'main.js', externalResources: resources },
    project.root,
  );
  assert.deepEqual(
    Object.values(context.config.externalResources).map(
      (value) => value.loader,
    ),
    ['url', 'raw', undefined, 'json', 'raw'],
  );
  assert.equal('loader' in resources['core?url'], false);
  await assert.rejects(
    createContext(
      {
        entry: 'main.js',
        externalResources: {
          'core?url&raw': { url: 'https://example.test/file.svg' },
        },
      },
      project.root,
    ),
    /Missing resource loader/,
  );
});

test.for(['externalGlobals', 'externalResources', 'externalImports'] as const)(
  'external maps reject invalid values: %s',
  async (field, { project }) => {
    for (const value of [null, [], 42, 'invalid']) {
      await assert.rejects(
        createContext(
          { entry: 'main.js', [field]: value } as unknown as MonkeyOptions,
          project.root,
        ),
        /must be an object/,
      );
    }
    const context = await createContext({ entry: 'main.js' }, project.root);
    assert.deepEqual(context.config[field], {});
    assert.equal(Object.isFrozen(context.config[field]), true);
  },
);

const resolveCdnUrl = () => 'https://example.test/module.js';
test.for([
  ['externalGlobals', {}],
  ['externalGlobals', { global: 'Library', url: [] }],
  ['externalGlobals', { name: 'Library', urls: [] }],
  ['externalGlobals', { name: 'Library', url: '' }],
  ['externalGlobals', { name: 'Library', url: [42] }],
  ['externalGlobals', { name: 'Library', url: [{ local: true }] }],
  ['externalImports', { url: resolveCdnUrl }],
  ['externalGlobals', { name: 'Remote', url: resolveCdnUrl }],
  [
    'externalGlobals',
    { name: 'Remote', url: ['https://example.test/setup.js', resolveCdnUrl] },
  ],
  ['externalResources', { url: resolveCdnUrl }],
  ['externalImports', { url: { local: 'true', resolve: resolveCdnUrl } }],
  [
    'externalImports',
    { url: { local: true, path: 1, resolve: resolveCdnUrl } },
  ],
  ['externalResources', { url: { local: null, resolve: resolveCdnUrl } }],
  [
    'externalResources',
    { url: { local: false, resolve: resolveCdnUrl, extra: 1 } },
  ],
  [
    'externalGlobals',
    { name: 'Library', url: [['https://example.test/library.js']] },
  ],
  ['externalResources', { loader: 'raw', url: ['https://example.test/data'] }],
  ['externalGlobals', { name: undefined, url: [] }],
  ['externalGlobals', { loader: 'raw', url: 'https://example.test/data' }],
  ['externalGlobals', { type: 'global', name: 'Library', url: [] }],
  ['externalGlobals', { name: 'Library', loader: 'raw', url: [] }],
  ['externalResources', {}],
  ['externalResources', { global: 'Library', url: [] }],
  [
    'externalResources',
    { type: 'resource', loader: 'raw', url: 'https://example.test/data' },
  ],
  [
    'externalResources',
    { loader: 'raw', url: 'https://example.test/data', urls: [] },
  ],
] as const)(
  'external maps validate their own entry shape: %j',
  async ([field, value], { project }) => {
    await assert.rejects(
      createContext(
        {
          entry: 'main.js',
          [field]: { remote: value },
        } as unknown as MonkeyOptions,
        project.root,
      ),
      /Unknown|Invalid|Missing/,
    );
  },
);

test('the same import cannot be both an external global and an external resource', async ({
  project,
}) => {
  await assert.rejects(
    createContext(
      {
        entry: 'main.js',
        externalGlobals: { shared: { name: 'Library', url: [] } },
        externalResources: {
          shared: { loader: 'raw', url: 'https://example.test/data' },
        },
      },
      project.root,
    ),
    /Import shared cannot appear in both externalGlobals and externalResources/,
  );
});
