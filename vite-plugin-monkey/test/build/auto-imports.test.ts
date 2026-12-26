import assert from 'node:assert/strict';
import { vi } from 'vitest';
import { npmCdn } from '../../src/node/index.ts';
import { isStandaloneModule } from '../../src/node/dependencies/auto-imports.ts';
import { test } from '../support/fixture.ts';

test('auto checks actual module syntax including computed imports and re-exports', () => {
  assert.ok(
    isStandaloneModule(`// import './ignored.js';
    const text = "import('./sample.js')";
    export { text }; export default await Promise.resolve(1);`),
  );
  for (const source of [
    "import './dependency.js'",
    "import 'https://example.test/dependency.js'",
    "export * from './dependency.js'",
    "export { answer } from './dependency.js'",
    "export const load = () => import('./dependency.js')",
    'export const load = name => import(name)',
    "export const url = new URL('./module.wasm', import.meta.url)",
    'export default import.meta',
  ])
    assert.equal(isStandaloneModule(source), false, source);
});

const pkg = '{"name":"fixture-lib","version":"1.2.3","main":"index.js"}';

test('main and Worker imports use native URLs without inspection or grants by default', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': pkg,
    'node_modules/fixture-lib/index.js': 'export const answer = 42;',
    'main.js': `import W from './worker.js?worker';
      globalThis.start = () => [new W(), import('remote')];`,
    'worker.js':
      "import { answer } from 'fixture-lib'; self.postMessage(answer);",
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  const script = await project.buildScript({
    externalImports: {
      remote: { url: 'https://example.test/remote.js' },
      'fixture-lib': npmCdn.jsdelivr(),
    },
  });
  assert.equal(fetch.mock.calls.length, 0);
  assert.ok(script.code.includes('https://example.test/remote.js'));
  assert.ok(
    script.code.includes(
      'https://cdn.jsdelivr.net/npm/fixture-lib@1.2.3/index.js',
    ),
  );
  assert.doesNotMatch(
    script.code,
    /@resource|@grant|GM_getResourceText|virtual:monkey-import:/,
  );
});

test('auto uses local entries and explicit package paths without fetching', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': pkg,
    'node_modules/fixture-lib/index.js': "export * from './dependency.js';",
    'node_modules/fixture-lib/dist/browser.js': 'export const answer = 42;',
    'main.js': "globalThis.load = () => import('fixture-lib');",
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  for (const dependency of [
    npmCdn.jsdelivr(),
    npmCdn.jsdelivr({ path: 'dist/browser.js' }),
    {
      url: {
        path: 'dist/browser.js',
        resolve: () => 'https://example.test/fixture-lib@1.2.3/dist/browser.js',
      },
    },
  ]) {
    const explicit = dependency.url.path !== undefined;
    const script = await project.buildScript({
      externalImports: { 'fixture-lib': { ...dependency, resource: 'auto' } },
    });
    assert.equal(/@resource\s+import:fixture-lib/.test(script.code), explicit);
    assert.equal(script.code.includes('GM_getResourceText'), explicit);
    assert.ok(
      script.code.includes(
        'fixture-lib@1.2.3/' + (explicit ? 'dist/browser.js' : 'index.js'),
      ),
    );
    assert.doesNotMatch(script.code, /virtual:monkey-import:|node_modules/);
  }
  assert.equal(fetch.mock.calls.length, 0);
});

test('auto prefers a local file even when a Worker imports the same URL under a remote alias', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': pkg,
    'node_modules/fixture-lib/index.js': "export * from './dependency.js';",
    'main.js': `import W from './worker.js?worker';
      globalThis.start = () => [new W(), import('fixture-lib')];`,
    'worker.js': "import { answer } from 'remote'; self.postMessage(answer);",
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  const url = 'https://cdn.jsdelivr.net/npm/fixture-lib@1.2.3/index.js';
  const script = await project.buildScript({
    externalImports: {
      remote: { url, resource: 'auto' },
      'fixture-lib': npmCdn.jsdelivr({ resource: 'auto' }),
    },
  });
  assert.equal(fetch.mock.calls.length, 0);
  assert.equal(script.code.split(url).length - 1, 2);
  assert.doesNotMatch(script.code, /@resource|virtual:monkey-import:/);
});

test('auto fetches missing CDN files and remote-only links, skipping discarded imports', async ({
  project,
}) => {
  await project.write({
    'node_modules/fixture-lib/package.json': pkg,
    'node_modules/fixture-lib/index.js': "import './sibling.js';",
    'main.js': `if (false) import('discarded');
      globalThis.load = () => Promise.all([import('fixture-lib'), import('fixture-lib'), import('direct')]);`,
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response('export const answer = 42;'));
  for (const dependency of [
    npmCdn.unpkg({ path: 'dist/absent.js', resource: 'auto' }),
    npmCdn.cdnjs({ resource: 'auto' }),
  ]) {
    fetch.mockClear();
    const script = await project.buildScript({
      externalImports: {
        'fixture-lib': dependency,
        direct: { url: 'https://example.test/direct.js', resource: 'auto' },
        discarded: { url: 'https://example.test/unused.js', resource: 'auto' },
      },
    });
    assert.equal(fetch.mock.calls.length, 2);
    assert.match(script.code, /@resource\s+import:fixture-lib/);
    assert.match(script.code, /@resource\s+import:direct/);
    assert.doesNotMatch(script.code, /unused\.js|virtual:monkey-import:/);
  }
});

test('auto falls back to the native URL on HTTP, network and parse errors', async ({
  project,
}) => {
  await project.write({
    'main.js': "globalThis.load = () => import('remote');",
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response('export const = broken'));
  const url = 'https://example.test/remote.js';
  for (let i = 0; i < 3; i++) {
    const script = await project.buildScript({
      externalImports: { remote: { url, resource: 'auto' } },
    });
    assert.ok(script.code.includes(url));
    assert.doesNotMatch(
      script.code,
      /@resource|GM_getResourceText|virtual:monkey-import:/,
    );
  }
  assert.equal(fetch.mock.calls.length, 3);
});

test('only explicit auto inspects the module among all resource modes', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "globalThis.load = () => [import('cached'), import('native'), import('omitted'), import('auto')];",
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response('export default 1'));
  const script = await project.buildScript({
    externalImports: {
      cached: { url: 'https://example.test/cached.js', resource: true },
      native: { url: 'https://example.test/native.js', resource: false },
      omitted: { url: 'https://example.test/omitted.js' },
      auto: { url: 'https://example.test/auto.js', resource: 'auto' },
    },
  });
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(fetch.mock.calls[0][0], 'https://example.test/auto.js');
  assert.match(script.code, /@resource\s+import:cached/);
  assert.match(script.code, /@resource\s+import:auto/);
  assert.doesNotMatch(script.code, /import:(native|omitted)/);
});

test.for(['none', [], ['GM_getValue'], ['GM_getResourceText']] as const)(
  'main and Worker auto imports respect fixed permissions before inspection: %j',
  async (grant, { project }) => {
    await project.write({
      'main.js': `import W from './worker.js?worker&inline'; import {answer} from 'main-lib';
        globalThis.start = () => [answer, new W()];`,
      'worker.js':
        "self.onmessage = async () => self.postMessage((await import('auto-lib')).answer);",
    });
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response('export const answer = 42;'),
      );
    const script = await project.buildScript({
      externalImports: {
        'main-lib': { url: 'https://example.test/main.js', resource: 'auto' },
        'auto-lib': { url: 'https://example.test/worker.js', resource: 'auto' },
      },
      userscript: { grant: grant === 'none' ? grant : [...grant] },
    });
    const allowed = grant[0] === 'GM_getResourceText';
    assert.equal(fetch.mock.calls.length, allowed ? 2 : 0);
    assert.equal(/@resource\s+import:main-lib/.test(script.code), allowed);
    assert.equal(/@resource\s+import:auto-lib/.test(script.code), allowed);
    assert.equal(script.code.includes('GM_getResourceText'), allowed);
    assert.ok(script.code.includes('https://example.test/main.js'));
    assert.ok(script.code.includes('https://example.test/worker.js'));
    assert.doesNotMatch(script.code, /virtual:monkey-import:/);
  },
);

test.for(['none', 'filter', 'accept'] as const)(
  'grant callback can decide once for main and Worker auto caching: %s',
  async (mode, { project }) => {
    await project.write({
      'node_modules/fixture-lib/package.json': pkg,
      'node_modules/fixture-lib/index.js': '',
      'main.js': `import W from './worker.js?worker';
        ${mode === 'none' ? '' : "import { GM_getValue } from '$'; globalThis.data = GM_getValue('key');"}
        globalThis.start = () => [import('fixture-lib'), new W()];`,
      'worker.js':
        "import { answer } from 'fixture-lib'; self.postMessage(answer);",
    });
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('export const answer = 42;'));
    const resolve = vi.fn(() => 'https://example.test/shared.js');
    let calls = 0;
    const script = await project.buildScript({
      externalImports: {
        'fixture-lib': { url: { local: false, resolve }, resource: 'auto' },
      },
      userscript: {
        grant(grants) {
          calls++;
          assert.deepEqual(
            grants.sort(),
            mode === 'none'
              ? ['GM_getResourceText']
              : ['GM_getResourceText', 'GM_getValue'],
          );
          if (mode === 'none') return 'none';
          return mode === 'filter' ? ['GM_getValue'] : grants;
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(fetch.mock.calls.length, 1);
    assert.equal(resolve.mock.calls.length, 1);
    assert.equal(script.code.includes('GM_getResourceText'), mode === 'accept');
    assert.equal(script.code.includes('@resource'), mode === 'accept');
    assert.equal(
      script.code.split('https://example.test/shared.js').length - 1,
      mode === 'accept' ? 1 : 2,
    );
    if (mode === 'none') assert.match(script.code, /@grant\s+none/);
    assert.doesNotMatch(script.code, /virtual:monkey-import:/);
  },
);

test.for(['entry', 'worker'] as const)(
  'grant callback sees retained CSS and %s assets before choosing auto caching',
  async (where, { project }) => {
    const asset = "import url from './sample.wasm?url'; globalThis.url = url;";
    await project.write({
      'main.js': `import W from './worker.js?worker&inline';
      import './style.css'; import {answer} from 'lib';
      globalThis.start = () => [answer, new W()];
      ${where === 'entry' ? asset : ''}`,
      'worker.js': where === 'worker' ? asset : 'self.postMessage(1);',
      'sample.wasm': 'sample',
      'style.css': 'body { color: red; }',
    });
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response('export const answer = 42;'),
      );
    let calls = 0;
    const script = await project.buildScript({
      assetPublicPath: 'https://example.test/assets/',
      externalImports: {
        lib: { url: 'https://example.test/lib.js', resource: 'auto' },
      },
      userscript: {
        grant(grants) {
          calls++;
          assert.deepEqual(grants.sort(), [
            'GM_addStyle',
            'GM_getResourceText',
            'GM_getResourceURL',
          ]);
          return grants.filter((name) => name !== 'GM_getResourceText');
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(fetch.mock.calls.length, 1);
    assert.doesNotMatch(
      script.code,
      /@grant\s+GM_getResourceText|@resource\s+import:lib/,
    );
  },
);

test.for([
  ['raw resource', "import text from 'data?raw'; globalThis.text = text;"],
  ['forced cache', "globalThis.load = () => import('forced');"],
] as const)(
  'declining auto caching cannot drop the text grant required by a %s',
  async ([, source], { project }) => {
    await project.write({
      'main.js': source + "globalThis.auto = () => import('candidate');",
    });
    using fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('export default 1'));
    const requests: string[][] = [];
    await assert.rejects(
      project.buildScript({
        externalImports: {
          candidate: {
            url: 'https://example.test/candidate.js',
            resource: 'auto',
          },
          forced: { url: 'https://example.test/forced.js', resource: true },
        },
        externalResources: {
          'data?raw': { url: 'https://example.test/data.txt' },
        },
        userscript: {
          grant(grants) {
            requests.push(grants);
            return [];
          },
        },
      }),
      /userscript.grant callback must include GM_getResourceText/,
    );
    assert.deepEqual(requests, [['GM_getResourceText']]);
    assert.equal(fetch.mock.calls.length, 1);
  },
);

test('non-standalone auto imports contribute no candidate grant to the callback', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css'; import { GM_getValue } from '$';
      globalThis.data = GM_getValue('key');
      globalThis.load = () => import('remote');`,
    'style.css': 'body { color: red; }',
  });
  using fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response("export * from './sibling.js'"));
  const requests: string[][] = [];
  const script = await project.buildScript({
    externalImports: {
      remote: { url: 'https://example.test/remote.js', resource: 'auto' },
    },
    userscript: {
      grant(grants) {
        requests.push(grants.sort());
        return ['GM_getValue'];
      },
    },
  });
  assert.deepEqual(requests, [['GM_addStyle', 'GM_getValue']]);
  assert.equal(fetch.mock.calls.length, 1);
  assert.match(script.code, /@grant\s+GM_getValue/);
  assert.doesNotMatch(
    script.code,
    /@grant\s+GM_addStyle|GM_getResourceText|@resource/,
  );
});
