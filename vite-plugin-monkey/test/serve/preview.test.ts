import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { preview } from 'vite';
import monkey from '../../src/node/index.ts';
import { test } from '../support/fixture.ts';

test('preview encodes file names under base and forwards missing output errors', async ({
  project,
}) => {
  const file = 'space 中文 %.user.js';
  await project.write({ 'main.js': '', ['dist/' + file]: '// userscript' });
  const server = await preview({
    root: project.root,
    configFile: false,
    base: '/dev/',
    logLevel: 'silent',
    preview: { host: '127.0.0.1', port: 0, open: false },
    plugins: [
      monkey({
        entry: 'main.js',
        scriptFile: file,
        userscript: { grant: () => assert.fail('preview needs no grants') },
        metaFile: () => assert.fail('metaFile requires a build'),
        localFile: () => assert.fail('localFile requires watch mode'),
        transformMetadata: () => assert.fail('preview serves existing files'),
      }),
    ],
  });
  try {
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    for (const entry of ['/dev/', '/dev/index.html?install']) {
      const response = await fetch(origin + entry, { redirect: 'manual' });
      assert.equal(response.status, 302);
      assert.equal(
        response.headers.get('location'),
        '/dev/' + encodeURIComponent(file),
      );
      assert.equal(await response.text(), '');
    }
    assert.equal(
      await (await fetch(origin + '/dev/' + encodeURIComponent(file))).text(),
      '// userscript',
    );
    await fs.rename(
      path.join(project.root, 'dist'),
      path.join(project.root, 'moved-dist'),
    );
    assert.equal(
      (await fetch(origin + '/dev/', { signal: AbortSignal.timeout(3000) }))
        .status,
      500,
    );
  } finally {
    await server.close();
  }
});

test('preview includes an existing custom scriptFile alongside discovered userscripts', async ({
  project,
}) => {
  const scriptFile = 'my scripts/中文 % #.js';
  const outDir = 'release';
  await project.write({ 'main.js': 'globalThis.loaded = true;' });
  const script = await project.buildScript(
    { scriptFile },
    { build: { outDir, write: true } },
  );
  const server = await preview({
    root: project.root,
    configFile: false,
    base: '/dev/',
    build: { outDir },
    logLevel: 'silent',
    preview: { host: '127.0.0.1', port: 0, open: false },
    plugins: [monkey({ entry: 'main.js', scriptFile })],
  });
  try {
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    const index = () => fetch(origin + '/dev/', { redirect: 'manual' });
    const url = '/dev/my%20scripts/' + encodeURIComponent('中文 % #.js');
    const single = await index();
    assert.equal(single.status, 302);
    assert.equal(single.headers.get('location'), url);
    assert.equal(await (await fetch(origin + url)).text(), script.code);

    await project.write({ 'release/other+1.user.js': '// another script' });
    const multiple = await index();
    assert.equal(multiple.status, 200);
    const html = await multiple.text();
    assert.ok(html.includes(url));
    assert.ok(html.includes('/dev/other+1.user.js'));

    await fs.unlink(path.join(project.root, outDir, scriptFile));
    const remaining = await index();
    assert.equal(remaining.status, 302);
    assert.equal(remaining.headers.get('location'), '/dev/other+1.user.js');
    assert.equal(
      await (await fetch(origin + '/dev/other+1.user.js')).text(),
      '// another script',
    );
  } finally {
    await server.close();
  }
});
