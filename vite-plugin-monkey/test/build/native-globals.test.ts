import assert from 'node:assert/strict';
import { test } from '../support/fixture.ts';

test('configured but unused globals do not add a production initializer', async ({
  project,
}) => {
  await project.write({
    'main.js': 'class Map {}; globalThis.result = new Map();',
  });
  const script = await project.buildScript({
    nativeGlobals: { names: ['Map', 'Set'] },
  });
  assert.doesNotMatch(
    script.code,
    /iframe|_nativeGlobals|monkey-native-globals/,
  );
});

test('lazy modules omit unused native globals', async ({ project }) => {
  await project.write({
    'main.js': "globalThis.load = () => import('./lazy.js');",
    'lazy.js': 'export const value = 42;',
  });
  const plain = await project.buildScript({
    nativeGlobals: { names: ['XMLHttpRequest'] },
  });
  assert.doesNotMatch(
    plain.code,
    /iframe|_nativeGlobals|monkey-native-globals/,
  );
  const protectedScript = await project.buildScript({
    nativeGlobals: { names: ['Map', 'XMLHttpRequest'] },
  });
  assert.doesNotMatch(
    protectedScript.code,
    /iframe|_nativeGlobals|XMLHttpRequest/,
  );
});

test('a retained core-js import does not initialize unused iframe globals', async ({
  project,
}) => {
  await project.linkDependencies(['core-js-pure']);
  await project.write({ 'main.js': 'globalThis.result = new Map();' });
  const script = await project.buildScript({
    nativeGlobals: { names: ['Map', 'XMLHttpRequest'], source: 'polyfill' },
  });
  assert.doesNotMatch(
    script.code,
    /XMLHttpRequest|createElement\(["']iframe["']\)/,
  );
});

test('unused polyfills disappear when only an iframe API survives', async ({
  project,
}) => {
  await project.linkDependencies(['core-js-pure']);
  await project.write({
    'main.js': "globalThis.request = () => fetch('/data');",
  });
  const build = (names: string[]) =>
    project.buildScript({ nativeGlobals: { names, source: 'polyfill' } });
  const direct = await build(['fetch']);
  const mixed = await build(['Map', 'fetch', 'Set']);
  assert.equal(mixed.code, direct.code);
  assert.match(mixed.code, /\("fetch"\)/);
  assert.match(mixed.code, /createElement\("iframe"\)/);
  assert.doesNotMatch(mixed.code, /_rt|\.native\b/);
});

test('iframe-only selections bypass the core-js bundle', async ({
  project,
}) => {
  await project.write({
    'main.js': 'globalThis.result = new XMLHttpRequest();',
  });
  const names = ['XMLHttpRequest'];
  const direct = await project.buildScript({ nativeGlobals: { names } });
  const fallback = await project.buildScript({
    nativeGlobals: { names, source: 'polyfill' },
  });
  assert.match(direct.code, /XMLHttpRequest/);
  assert.equal(fallback.code, direct.code);
});

test('tree-shaken native references do not leave a bootstrap import', async ({
  project,
}) => {
  await project.write({
    'main.js': 'if (false) globalThis.result = new Map();',
  });
  const script = await project.buildScript({
    nativeGlobals: { names: ['Map'] },
  });
  assert.doesNotMatch(
    script.code,
    /iframe|_nativeGlobals|monkey-native-globals/,
  );
});

test('CommonJS dependencies only retain the globals they require', async ({
  project,
}) => {
  await project.write({
    'main.js': "import { value } from './dep.cjs'; globalThis.result = value;",
    'dep.cjs': 'exports.value = new Map();',
  });
  const script = await project.buildScript({
    nativeGlobals: { names: ['Map', 'XMLHttpRequest'] },
  });
  assert.match(script.code, /read\(["']Map["']\)/);
  assert.match(script.code, /\(function\(\) \{/);
  assert.doesNotMatch(script.code, /\b_rt\b|\b_nativeGlobals\b|prelude/);
  assert.doesNotMatch(script.code, /XMLHttpRequest/);
});
