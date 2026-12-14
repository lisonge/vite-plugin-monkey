import assert from 'node:assert/strict';
import { test } from '../support/fixture.ts';
import { createContext } from '../../src/node/config/context.ts';
import type { MonkeyOptions } from '../../src/node/index.ts';
import { renderMetadata } from '../support/metadata.ts';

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

test.for(['externalGlobals', 'externalResources'] as const)(
  'externalImports rejects duplicate entries in %s',
  async (field, { project }) => {
    await assert.rejects(
      createContext(
        {
          entry: 'main.js',
          externalImports: {
            fixture: { url: 'https://example.test/module.js' },
          },
          [field]: {
            fixture:
              field === 'externalGlobals'
                ? { global: 'Fixture', url: [] }
                : { url: 'https://example.test/module.js', loader: 'raw' },
          },
        },
        project.root,
      ),
      /cannot appear in both externalImports/,
    );
  },
);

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
  first.state.collectRequireUrls.push('https://example.test/a.js');
  assert.deepEqual(second.state.collectRequireUrls, []);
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

test('rejects cssInject method shorthand during configuration', async ({
  project,
}) => {
  for (const options of [
    {
      cssInject(css: string) {
        console.log(css);
      },
    },
    {
      async cssInject(css: string) {
        console.log(css);
      },
    },
  ]) {
    await assert.rejects(
      createContext({ entry: 'main.js', ...options }, project.root),
      /Invalid cssInject.*[Mm]ethod shorthand.*cssInject: \(css\) =>/,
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
  'rejects a global dependency without a string expression: %j',
  async (global, { project }) => {
    await assert.rejects(
      createContext(
        {
          entry: 'main.js',
          externalGlobals: { remote: { global, url: [] } },
        } as unknown as MonkeyOptions,
        project.root,
      ),
      { message: '[plugin-monkey] Invalid external global remote' },
    );
  },
);

test('none and explicit permissions enforce distinct contracts', async ({
  project,
}) => {
  const { root } = project;
  const none = await createContext(
    { entry: 'main.js', userscript: { grant: 'none' } },
    root,
  );
  assert.match(await renderMetadata(none, new Set(), 'build'), /@grant\s+none/);
  await assert.rejects(
    () => renderMetadata(none, new Set(['GM_getValue']), 'build'),
    /conflicts/,
  );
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
        vue: { global: 'window.Vue || {}', url: [] },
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

test('grant callbacks distinguish empty lists from none and preserve conflict checks', async ({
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
  await assert.rejects(
    renderMetadata(context, new Set(['GM_getValue']), 'build'),
    /none conflicts.*GM_getValue/,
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
  for (const loader of ['css', 'json', 'raw', 'url'])
    await createContext(input(loader), project.root);
  for (const loader of [
    undefined,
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

test('resource query loaders are inferred without overriding explicit loaders or mutating options', async ({
  project,
}) => {
  const resources = {
    'core?url': { url: 'https://example.test/core.js' },
    'text?other&raw': { url: 'https://example.test/text' },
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
    ['url', 'raw', 'json', 'raw'],
  );
  assert.equal('loader' in resources['core?url'], false);
  for (const name of [
    'core',
    'file.js',
    'data.json',
    'core?noturl',
    'core?url&raw',
  ]) {
    await assert.rejects(
      createContext(
        {
          entry: 'main.js',
          externalResources: {
            [name]: { url: 'https://example.test/file.js' },
          },
        },
        project.root,
      ),
      /Missing resource loader/,
    );
  }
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

test.for([
  ['externalGlobals', {}],
  ['externalGlobals', { global: 'Library', urls: [] }],
  ['externalGlobals', { global: 'Library', url: '' }],
  ['externalGlobals', { global: 'Library', url: [42] }],
  [
    'externalGlobals',
    { global: 'Library', url: [['https://example.test/library.js']] },
  ],
  ['externalResources', { loader: 'raw', url: ['https://example.test/data'] }],
  ['externalGlobals', { global: undefined, url: [] }],
  ['externalGlobals', { loader: 'raw', url: 'https://example.test/data' }],
  ['externalGlobals', { type: 'global', global: 'Library', url: [] }],
  ['externalGlobals', { global: 'Library', loader: 'raw', url: [] }],
  ['externalResources', {}],
  ['externalResources', { url: 'https://example.test/data.json' }],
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
        externalGlobals: { shared: { global: 'Library', url: [] } },
        externalResources: {
          shared: { loader: 'raw', url: 'https://example.test/data' },
        },
      },
      project.root,
    ),
    /Import shared cannot appear in both externalGlobals and externalResources/,
  );
});
