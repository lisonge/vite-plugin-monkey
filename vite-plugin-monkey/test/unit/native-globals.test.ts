import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseSync } from 'vite';
import { test } from '../support/fixture.ts';
import {
  injectGlobals,
  globalsFilter,
} from '../../src/node/native-globals/inject.ts';
import { createContext } from '../support/metadata.ts';
import type { MonkeyOptions } from '../../src/node/config/types.ts';
import { resolvePolyfill } from '../../src/node/native-globals/polyfill.ts';

test('additional core-js entries export callable globals rather than method namespaces', () => {
  const require = createRequire(import.meta.url);
  for (const name of [
    'AggregateError',
    'SuppressedError',
    'DOMException',
    'Iterator',
    'AsyncIterator',
    'DisposableStack',
    'AsyncDisposableStack',
    'parseInt',
    'parseFloat',
    'atob',
    'btoa',
    'escape',
    'unescape',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'clearImmediate',
  ]) {
    const polyfill = resolvePolyfill(name);
    assert.ok(polyfill, name);
    assert.equal(polyfill.importName, 'default', name);
    assert.equal(typeof require(polyfill.entry), 'function', name);
  }
  for (const name of [
    'Object',
    'Array',
    'String',
    'Date',
    'Math',
    'console',
    'XMLHttpRequest',
    'fetch',
    'document',
  ])
    assert.equal(resolvePolyfill(name), undefined, name);
});

function inject(code: string) {
  return injectGlobals(
    code,
    parseSync('test.js', code, { sourceType: 'module' }).program,
    [{ from: 'virtual:monkey-native-globals', imports: ['Map', 'Set'] }],
  );
}

test('prefilter matches complete names, including dollar signs, and can be reused', () => {
  const filter = globalsFilter(['Map', 'Set', '$custom', 'custom$']);
  for (const code of ['Map', 'new Set()', '$custom()', 'custom$()', 'Map'])
    assert.equal(filter.test(code), true, code);
  for (const code of [
    'WeakMap',
    'MapLike',
    'SetValue',
    'mySet',
    '_Map',
    '$Map',
    'Map$',
    'custom()',
    '$customValue',
    'custom$value',
  ])
    assert.equal(filter.test(code), false, code);
});

test.for([
  `class Map {}; new Map();`,
  `new Map(); const Map = Custom;`,
  `import { Map } from 'other'; new Map();`,
  `const { Map } = other; new Map();`,
  `function Map() {}; new Map();`,
  `function f(Map) { return new Map(); }`,
  `try {} catch (Map) { new Map(); }`,
  `{ class Map {}; new Map(); }`,
  `function f() { new Map(); if (true) { var Map; } }`,
  `const text = 'Map'; obj.Map; globalThis.Map; ({ Map: 1 });`,
  `const x = class Map { method() { return Map; } };`,
  `class X { Map() {} }; Map: for (;;) { break Map; }`,
])('does not inject locally bound names or property names: %s', (code) => {
  assert.equal(inject(code), undefined);
});

test.for([
  `new Map();`,
  `const C = Map;`,
  `const x = { Map };`,
  `obj[Map];`,
  `const { [Map]: value } = obj;`,
  `const { value = Map } = obj;`,
  `function f(Map) { return Map; } new Map();`,
  `{ class Map {}; new Map(); } new Map();`,
  `const C = class Map {}; new Map();`,
  `new M\\u0061p();`,
  `function f(value = Map) { var Map; return value; }`,
  `switch (Map) { case 1: let Map; break; }`,
])('injects free references only: %s', (code) => {
  const result = inject(code)!;
  assert.ok(result);
  assert.equal(
    result.code,
    'import { Map } from "virtual:monkey-native-globals";\n' + code,
  );
  assert.ok(result.map.mappings);
});

test('combines requested imports in one statement and preserves hashbangs', () => {
  const code = '#!/usr/bin/env node\nnew Set(); new Map(); new Map();';
  assert.equal(
    inject(code)?.code,
    '#!/usr/bin/env node\nimport { Map, Set } from "virtual:monkey-native-globals";\nnew Set(); new Map(); new Map();',
  );
});

test('native globals default to an empty list and iframe; names are deduplicated', async ({
  project,
}) => {
  const empty = await createContext({ entry: 'main.js' }, project.root);
  assert.deepEqual(empty.config.nativeGlobals, { names: [], source: 'iframe' });
  const { config } = await createContext(
    { entry: 'main.js', nativeGlobals: { names: ['Map', 'Map', 'console'] } },
    project.root,
  );
  assert.deepEqual(config.nativeGlobals, {
    names: ['Map', 'console'],
    source: 'iframe',
  });
});

test.for([
  [{ nativeGlobals: ['Map'] }, /nativeGlobals must be an object/],
  [{ nativeGlobalsSource: 'iframe' }, /Unknown options.nativeGlobalsSource/],
  [{ nativeGlobals: { source: 'iframe' } }, /nativeGlobals.names/],
  [{ nativeGlobals: { names: 'Map' } }, /nativeGlobals.names/],
  [{ nativeGlobals: { names: [1] } }, /nativeGlobals.names/],
  [{ nativeGlobals: { names: ['window.Map'] } }, /nativeGlobals.names/],
  [{ nativeGlobals: { names: ['class'] } }, /nativeGlobals.names/],
  [
    { nativeGlobals: { names: [], extra: true } },
    /Unknown nativeGlobals.extra/,
  ],
  [
    { nativeGlobals: { names: ['Map'], source: 'core-js-pure' } },
    /nativeGlobals.source/,
  ],
  [
    { nativeGlobals: { names: ['GM_getValue'] }, autoImportGmApi: true },
    /autoImportGmApi/,
  ],
] as const)(
  'rejects invalid native globals options: %j',
  async ([options, error], { project }) => {
    await assert.rejects(
      createContext(
        { entry: 'main.js', ...options } as unknown as MonkeyOptions,
        project.root,
      ),
      error,
    );
  },
);
