import monkey from '../../src/node/index.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from '../support/fixture.ts';
import { grantNames } from '../../src/node/permissions/names.ts';

test('development skips output callbacks and CSS injector serialization', async ({
  project,
}) => {
  await project.write({ 'main.js': '' });
  const cssInject = (css: string) => console.log(css);
  cssInject.toString = () => assert.fail('cssInject requires a build');
  const { origin } = await project.serve({
    metaFile: () => assert.fail('metaFile requires a build'),
    localFile: () => assert.fail('localFile requires watch mode'),
    cssInject,
  });
  const response = await fetch(origin + '/__monkey-install.user.js');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /==UserScript==/);
});

test('grant callbacks receive fresh copies of all supported development grants', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.answer = 42;' });
  const expected = [...grantNames];
  const { origin } = await project.serve({
    userscript: {
      grant(grants) {
        assert.deepEqual(grants, expected);
        grants.length = 0;
        grants.push('GM_getValue');
        return grants;
      },
    },
  });
  for (let i = 0; i < 2; i++) {
    const response = await fetch(origin + '/__monkey-install.user.js');
    assert.equal(response.status, 200);
    const code = await response.text();
    assert.deepEqual(
      [...code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]),
      ['GM_getValue'],
    );
  }
});

test('the development installer disables updates from release URLs', async ({
  project,
}) => {
  await project.write({ 'main.js': '' });
  const { origin } = await project.serve({
    userscript: {
      downloadURL: 'https://example.test/script.user.js',
      updateURL: 'https://example.test/script.meta.js',
    },
  });
  const response = await fetch(origin + '/__monkey-install.user.js');
  const code = await response.text();
  assert.match(code, /^\/\/ @downloadURL +none$/m);
  assert.match(code, /^\/\/ @updateURL +none$/m);
  assert.doesNotMatch(code, /https:\/\/example\.test/);
});

test('transforms development metadata after applying the name prefix', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.answer = 42;' });
  const { origin } = await project.serve({
    userscript: { name: 'Fixture', grant: [] },
    async transformMetadata({ target, entries }) {
      return [...entries, ['target', target]];
    },
  });
  const response = await fetch(origin + '/__monkey-install.user.js');
  assert.equal(response.status, 200);
  const code = await response.text();
  assert.match(code, /@name +\[dev\] Fixture/);
  assert.match(code, /@target +serve\n\/\/ ==\/UserScript==/);
  assert.ok(code.includes(origin + '/__monkey-entry.js'));
});

test.for(['/', '/dev/'])(
  'installation and entry endpoints work with base=%s',
  async (base, { project }) => {
    await project.write({ 'main.js': 'globalThis.answer = 42;' });
    const { origin } = await project.serve(
      { userscript: { name: 'Fixture', match: 'https://example.test/*' } },
      { base },
    );
    const target = new URL(base + '__monkey-install.user.js', origin);
    target.searchParams.set('origin', origin);
    for (const entry of new Set([
      '/',
      '/index.html',
      base,
      base + 'index.html',
    ])) {
      const response = await fetch(origin + entry + '?install', {
        redirect: 'manual',
      });
      assert.equal(response.status, 302);
      assert.equal(response.headers.get('location'), target.href);
      assert.equal(await response.text(), '');
    }
    const install = await fetch(
      `${origin}/__monkey-install.user.js?origin=${encodeURIComponent(origin)}`,
    );
    assert.equal(install.status, 200);
    assert.match(install.headers.get('content-type')!, /javascript/);
    assert.equal(install.headers.get('access-control-allow-origin'), '*');
    assert.equal(
      install.headers.get('access-control-allow-private-network'),
      'true',
    );
    const code = await install.text();
    assert.match(code, /==UserScript==/);
    assert.match(code, /Fixture/);
    assert.ok(code.includes(`${origin}${base}__monkey-entry.js`));
    const key = code.match(/__monkey-sandbox-[\w-]+/)?.[0];
    assert.ok(key);
    const config = await fetch(`${origin}${base}@id/virtual:monkey-config`);
    assert.ok((await config.text()).includes(key));
    const entry = await fetch(`${origin}/__monkey-entry.js`);
    assert.equal(entry.status, 200);
    assert.match(await entry.text(), /main\.js/);
    const module = await fetch(`${origin}${base}main.js`);
    assert.equal(module.status, 200);
    assert.match(await module.text(), /answer = 42/);
  },
);

for (const outsideRoot of [false, true]) {
  test.for(['/', '/dev/'])(
    `entry files ${outsideRoot ? 'outside' : 'inside'} root preserve spaces, Unicode and % with base=%s`,
    async (base, { project }) => {
      const file = 'main 100% 入口.ts';
      const directory = outsideRoot ? 'shared' : 'app/src';
      await project.write({
        'app/package.json': '{"name":"entry-url-test"}',
        [`${directory}/${file}`]:
          'const answer: number = 42; export { answer };',
      });
      const { origin } = await project.serve(
        { entry: `${outsideRoot ? '../shared' : 'src'}/${file}` },
        { root: path.join(project.root, 'app'), base },
      );
      const response = await fetch(`${origin}${base}__monkey-entry.js`);
      assert.equal(response.status, 200);
      const imports = [
        ...(await response.text()).matchAll(
          /await import\(new URL\(("(?:\\.|[^"\\])*"), import\.meta\.url\)\.href\);/g,
        ),
      ];
      const entryUrl = new URL(JSON.parse(imports.at(-1)![1]), response.url);
      assert.equal(entryUrl.hash, '');
      assert.equal(entryUrl.search, '');
      assert.ok(entryUrl.pathname.endsWith('/' + encodeURIComponent(file)));
      if (outsideRoot) assert.ok(entryUrl.pathname.startsWith(base + '@fs/'));
      else
        assert.equal(
          entryUrl.pathname,
          base + 'src/' + encodeURIComponent(file),
        );
      const module = await fetch(entryUrl);
      assert.equal(module.status, 200);
      assert.match(module.headers.get('content-type')!, /javascript/);
      const code = await module.text();
      const { answer } = await import(
        'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
      );
      assert.equal(answer, 42);
    },
  );
}

test('entry bootstrap encodes # as a filename character rather than a URL fragment', async ({
  project,
}) => {
  await project.write({ 'main#entry.ts': 'export const answer = 42;' });
  const { origin } = await project.serve(
    { entry: 'main#entry.ts' },
    { base: '/dev/' },
  );
  const response = await fetch(origin + '/dev/__monkey-entry.js');
  assert.equal(response.status, 200);
  const code = await response.text();
  const imports = [
    ...code.matchAll(
      /await import\(new URL\(("(?:\\.|[^"\\])*"), import\.meta\.url\)\.href\);/g,
    ),
  ];
  const entryUrl = new URL(JSON.parse(imports.at(-1)![1]), response.url);
  assert.equal(entryUrl.pathname, '/dev/main%23entry.ts');
  assert.equal(entryUrl.hash, '');
  assert.equal(decodeURIComponent(entryUrl.pathname), '/dev/main#entry.ts');
  // This checks bootstrap encoding only: Vite's module loader does not support
  // # in source filenames, so this is not an executable-entry regression.
});
test('client bridge does not mount APIs on the page window', async ({
  project,
}) => {
  await project.write({ 'main.js': '' });
  const { origin } = await project.serve();
  const response = await fetch(`${origin}/__monkey-gm.api.js`);
  assert.equal(response.status, 404);
  const entry = await fetch(`${origin}/__monkey-entry.js`);
  assert.doesNotMatch(await entry.text(), /gm\.api\.js/);
});

test.for([undefined, false, true, '/install'])(
  'Vite owns server.open=%s',
  async (open, { project }) => {
    await project.write({ 'main.js': '' });
    const server = await project.createServer({
      server: { open },
      plugins: [monkey({ entry: 'main.js' })],
    });
    assert.equal(server.config.server.open, open ?? false);
  },
);

test.for([true, '/dev/?install', false])(
  'reopens only when the rendered development metadata changes with server.open=%s',
  async (open, { project }) => {
    await project.write({ 'main.js': '' });
    const userscript = { name: 'Fixture', match: 'https://example.test/*' };
    let version = '1';
    const opened: (boolean | string)[] = [];
    const { server } = await project.serve(
      {
        userscript,
        async transformMetadata({ entries }) {
          return [
            ...entries.filter(([key]) => key !== 'name'),
            ['version', version],
          ];
        },
      },
      {
        base: '/dev/',
        server: { open },
        plugins: [
          {
            name: 'record-browser-opens',
            configureServer(server) {
              server.openBrowser = () => {
                assert.ok(server.resolvedUrls);
                opened.push(server.config.server.open);
              };
            },
          },
        ],
      },
    );
    assert.deepEqual(opened, open ? [open] : []);
    userscript.name = 'Filtered out';
    await server.restart();
    assert.deepEqual(opened, open ? [open] : []);
    userscript.match = 'https://other.test/*';
    await server.restart();
    assert.deepEqual(opened, open ? [open, open] : []);
    version = '2';
    await server.restart();
    await server.restart();
    assert.deepEqual(opened, open ? [open, open, open] : []);
  },
);
