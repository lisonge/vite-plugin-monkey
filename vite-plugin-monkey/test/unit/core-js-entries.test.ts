import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from '../support/fixture.ts';
import { resolvePolyfill } from '../../src/node/native-globals/polyfill.ts';

const require = createRequire(import.meta.url);
const root = path.dirname(require.resolve('core-js-pure/package.json'));
const globals: Record<string, string[]> = {
  'aggregate-error': ['AggregateError'],
  'async-disposable-stack': ['AsyncDisposableStack'],
  'async-iterator': ['AsyncIterator'],
  atob: ['atob'],
  btoa: ['btoa'],
  'clear-immediate': ['clearImmediate'],
  'disposable-stack': ['DisposableStack'],
  'dom-exception': ['DOMException'],
  error: [
    'Error',
    'EvalError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'TypeError',
    'URIError',
  ],
  escape: ['escape'],
  'global-this': ['globalThis'],
  iterator: ['Iterator'],
  json: ['JSON'],
  map: ['Map'],
  number: ['Number'],
  'parse-float': ['parseFloat'],
  'parse-int': ['parseInt'],
  promise: ['Promise'],
  'queue-microtask': ['queueMicrotask'],
  reflect: ['Reflect'],
  regexp: ['RegExp'],
  self: ['self'],
  set: ['Set'],
  'set-immediate': ['setImmediate'],
  'set-interval': ['setInterval'],
  'set-timeout': ['setTimeout'],
  'structured-clone': ['structuredClone'],
  'suppressed-error': ['SuppressedError'],
  symbol: ['Symbol'],
  'typed-array': [
    'Int8Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'Int16Array',
    'Uint16Array',
    'Int32Array',
    'Uint32Array',
    'Float32Array',
    'Float64Array',
  ],
  unescape: ['unescape'],
  url: ['URL'],
  'url-search-params': ['URLSearchParams'],
  'weak-map': ['WeakMap'],
  'weak-set': ['WeakSet'],
};
// These are namespaces of methods, helper functions, or empty pure constructors.
const excluded = [
  'array',
  'array-buffer',
  'data-view',
  'date',
  'dom-collections',
  'function',
  'get-iterator',
  'get-iterator-method',
  'instance',
  'is-iterable',
  'math',
  'object',
  'string',
];
const proposals: Record<string, string[]> = {
  observable: ['Observable'],
  'composite-key': ['compositeKey'],
  'composite-symbol': ['compositeSymbol'],
};
const roots = (tier: string) =>
  readdirSync(path.join(root, tier))
    .filter((name) => name !== 'index.js' && name !== 'README.md')
    .map((name) => name.replace(/\.js$/, ''))
    .sort();

test('public core-js entry families are all accounted for by the audit', () => {
  const actual = roots('actual');
  assert.deepEqual(actual, [...Object.keys(globals), ...excluded].sort());
  assert.deepEqual(
    roots('full'),
    [...actual, 'bigint', ...Object.keys(proposals)].sort(),
  );
  for (const tier of ['es', 'stable'])
    assert.deepEqual(
      roots(tier).filter((name) => !actual.includes(name)),
      [],
    );
  const typedEntries = readdirSync(path.join(root, 'actual/typed-array'))
    .filter((name) => /^(?:u?int|float).*array\.js$/.test(name))
    .map((name) => 'core-js-pure/actual/typed-array/' + name.slice(0, -3))
    .sort();
  assert.deepEqual(
    globals['typed-array'].map((name) => resolvePolyfill(name)?.entry).sort(),
    typedEntries,
  );
  const constructors = readdirSync(path.join(root, 'actual'), {
    encoding: 'utf8',
    recursive: true,
  })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('/constructor.js'))
    .sort();
  assert.deepEqual(constructors, [
    'array-buffer/constructor.js',
    'async-disposable-stack/constructor.js',
    'disposable-stack/constructor.js',
    'dom-exception/constructor.js',
    'error/constructor.js',
    'number/constructor.js',
    'regexp/constructor.js',
  ]);
});

test('all audited globals have usable public exports', () => {
  for (const [tier, families] of [
    ['actual', globals],
    ['full', proposals],
  ] as const) {
    for (const names of Object.values(families))
      for (const name of names) {
        const polyfill = resolvePolyfill(name);
        assert.ok(polyfill, name);
        const { entry, importName } = polyfill;
        assert.ok(entry.startsWith(`core-js-pure/${tier}/`), name);
        const module = require(entry);
        const value = importName === 'default' ? module : module[importName];
        assert.equal(
          typeof value,
          ['JSON', 'Reflect', 'globalThis', 'self'].includes(name)
            ? 'object'
            : 'function',
          name,
        );
      }
  }
});

test('JSON and Reflect retain native methods; error exports are constructors', () => {
  for (const [name, native] of [
    ['JSON', JSON],
    ['Reflect', Reflect],
  ] as const) {
    const value = require(resolvePolyfill(name)!.entry);
    for (const key of Object.getOwnPropertyNames(native))
      assert.equal(
        typeof value[key],
        typeof (native as unknown as Record<PropertyKey, unknown>)[key],
        `${name}.${String(key)}`,
      );
  }
  const errors = require(resolvePolyfill('Error')!.entry);
  for (const name of globals.error) {
    const cause = {};
    const error = new errors[name]('message', { cause });
    assert.equal(error.name, name);
    assert.equal(error.message, 'message');
    assert.equal(error.cause, cause);
    assert.ok(error instanceof errors[name]);
  }
  assert.equal(require(resolvePolyfill('globalThis')!.entry), globalThis);
  assert.equal(require(resolvePolyfill('self')!.entry), globalThis);
});
