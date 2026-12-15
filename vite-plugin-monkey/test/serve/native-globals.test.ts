import assert from 'node:assert/strict';
import { test } from '../support/fixture.ts';

test('core-js-pure includes are merged and deduplicated without changing other optimizer options', async ({
  project,
}) => {
  await project.write({ 'main.js': 'new Map();' });
  await project.linkDependencies(['core-js-pure', 'vue']);
  const { server, origin } = await project.serve(
    {
      nativeGlobals: {
        names: ['Map', 'Set', 'console', 'XMLHttpRequest'],
        source: 'polyfill',
      },
    },
    {
      optimizeDeps: {
        include: ['vue', 'core-js-pure/actual/map'],
        exclude: ['unrelated'],
      },
    },
  );
  assert.deepEqual(server.config.optimizeDeps.include, [
    'vue',
    'core-js-pure/actual/map',
    'core-js-pure/actual/set',
  ]);
  assert.ok(server.config.optimizeDeps.exclude?.includes('unrelated'));
  const client = await (await fetch(origin + '/@vite/client')).text();
  assert.match(
    client.split('\n')[0],
    /import \{ Map, Set, console \} from .*monkey-native-globals/,
  );
  const main = await (await fetch(origin + '/main.js')).text();
  assert.match(main, /import \{ Map \} from .*monkey-native-globals/);
  const provider = await (
    await fetch(origin + '/@id/virtual:monkey-native-globals')
  ).text();
  assert.match(provider, /core-js-pure_actual_map/);
  assert.match(provider, /createElement\(['"]iframe['"]\)/);
  assert.match(provider, /read\("XMLHttpRequest"\)/);
  assert.doesNotMatch(provider, /core-js-pure_actual_(console|xml)/);
  assert.doesNotMatch(provider, /import \{ Map/);
});

test('iframe-only names need no core-js-pure dependency or optimizer entries', async ({
  project,
}) => {
  await project.write({ 'main.js': 'console.log(new XMLHttpRequest());' });
  const { server, origin } = await project.serve({
    nativeGlobals: {
      names: ['console', 'XMLHttpRequest', 'Object', 'Array', 'Math'],
      source: 'polyfill',
    },
  });
  assert.equal(server.config.optimizeDeps.include?.length ?? 0, 0);
  const provider = await (
    await fetch(origin + '/@id/virtual:monkey-native-globals')
  ).text();
  assert.match(provider, /createElement\(['"]iframe['"]\)/);
  assert.doesNotMatch(provider, /core-js-pure/);
});

test.for(['core-js-pure', 'core-js-pure/actual', 'core-js-pure/actual/map'])(
  'reports explicit optimizer exclusion conflicts: %s',
  async (exclude, { project }) => {
    await project.write({ 'main.js': 'new Map();' });
    await project.linkDependencies(['core-js-pure']);
    await assert.rejects(
      project.serve(
        { nativeGlobals: { names: ['Map'], source: 'polyfill' } },
        { optimizeDeps: { exclude: [exclude] } },
      ),
      /optimizeDeps.exclude/,
    );
  },
);

test('missing optional core-js-pure gives an installation hint', async ({
  project,
}) => {
  await project.write({ 'main.js': '' });
  await assert.rejects(
    project.serve({
      nativeGlobals: { names: ['Map'], source: 'polyfill' },
    }),
    /pnpm add core-js-pure/,
  );
});

test.for([undefined, { names: [], source: 'polyfill' }] as const)(
  'disabled native globals do not alter modules or optimizer options: %j',
  async (nativeGlobals, { project }) => {
    await project.write({ 'main.js': 'new Map();' });
    const { server, origin } = await project.serve({ nativeGlobals });
    assert.equal(server.config.optimizeDeps.include?.length ?? 0, 0);
    assert.doesNotMatch(
      await (await fetch(origin + '/main.js')).text(),
      /monkey-native-globals/,
    );
  },
);
