import assert from 'node:assert/strict';
import monkey from '../../src/node/index.ts';
import { test } from '../support/fixture.ts';
import { buildOutput, userScript } from '../support/project.ts';

test('script and meta share metadata from the userscript object', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.loaded = true;' });
  const result = await project.build({
    build: { write: true },
    plugins: [
      monkey({
        entry: 'main.js',
        scriptFile: 'fixture.user.js',
        metaFile: true,
        localFile: () => assert.fail('localFile requires watch mode'),
        userscript: { name: 'Fixture', version: '1.2.3' },
      }),
    ],
  });
  const script = userScript(result);
  assert.deepEqual(
    buildOutput(result)
      .map((item) => item.fileName)
      .sort(),
    ['fixture.meta.js', 'fixture.user.js'],
  );
  assert.doesNotMatch(script.code, /@require\s+file:/);
  const meta = buildOutput(result).find(
    (item) => item.fileName === 'fixture.meta.js',
  );
  assert.ok(meta?.type === 'asset');
  const comment = script.code.match(
    /^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/,
  )?.[0];
  assert.ok(comment);
  assert.equal(meta.source.toString(), comment);
  assert.match(comment, /@name\s+Fixture/);
});

test('emits metadata at the path returned by metaFile', async ({ project }) => {
  await project.write({ 'main.js': 'globalThis.loaded = true;' });
  const script = await project.buildScript({
    scriptFile: 'nested/example.user.js',
    metaFile: (file) => `meta/${file.replace(/\.user\.js$/, '.update.js')}`,
  });
  assert.deepEqual([...project.artifacts.keys()].sort(), [
    'meta/nested/example.update.js',
    'nested/example.user.js',
  ]);
  const meta = project.artifacts.get('meta/nested/example.update.js');
  assert.ok(meta);
  assert.equal(meta.toString(), script.code.split('\n\n')[0]);
});

test('transforms independent build and meta entries after collecting grants', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "import { GM_getValue } from '$'; globalThis.answer = GM_getValue('answer');",
  });
  const targets: string[] = [];
  const custom =
    '// ==UserScript==\n// @name Original\n// ==/UserScript==\n// custom';
  const script = await project.buildScript({
    userscript: { name: 'Original' },
    metaFile: 'custom.meta.js',
    async transformMetadata({ target, entries }) {
      targets.push(target);
      assert.deepEqual(entries[0], ['name', 'Original']);
      assert.ok(
        entries.some(
          ([key, value]) => key === 'grant' && value === 'GM_getValue',
        ),
      );
      if (target === 'meta') return custom;
      entries[0][1] = 'Modified';
      return [['noframes'], ...entries, ['custom', 'hello']];
    },
  });
  assert.deepEqual(targets, ['build', 'meta']);
  assert.match(
    script.code,
    /^\/\/ ==UserScript==\n\/\/ @noframes\n\/\/ @name +Modified\n/,
  );
  assert.match(script.code, /\/\/ @custom +hello\n\/\/ ==\/UserScript==\n\n/);
  assert.equal(project.artifacts.get('custom.meta.js')?.toString(), custom);
});

test('propagates metadata transform errors', async ({ project }) => {
  await project.write({ 'main.js': 'globalThis.loaded = true;' });
  await assert.rejects(
    project.buildScript({
      async transformMetadata() {
        throw new Error('metadata failed');
      },
    }),
    /metadata failed/,
  );
});
