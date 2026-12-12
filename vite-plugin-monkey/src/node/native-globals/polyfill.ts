import { createRequire } from 'node:module';
import path from 'node:path';

export const polyfillModulePattern = /\/node_modules\/core-js(?:-pure)?\//;

const actualNames: Record<string, string> = {
  Map: 'map',
  Set: 'set',
  WeakMap: 'weak-map',
  WeakSet: 'weak-set',
  Promise: 'promise',
  Symbol: 'symbol',
  Number: 'number',
  RegExp: 'regexp/constructor',
  JSON: 'json',
  Reflect: 'reflect',
  globalThis: 'global-this',
  self: 'self',
  AggregateError: 'aggregate-error',
  SuppressedError: 'suppressed-error',
  DOMException: 'dom-exception',
  Iterator: 'iterator',
  AsyncIterator: 'async-iterator',
  DisposableStack: 'disposable-stack',
  AsyncDisposableStack: 'async-disposable-stack',
  Int8Array: 'typed-array/int8-array',
  Uint8Array: 'typed-array/uint8-array',
  Uint8ClampedArray: 'typed-array/uint8-clamped-array',
  Int16Array: 'typed-array/int16-array',
  Uint16Array: 'typed-array/uint16-array',
  Int32Array: 'typed-array/int32-array',
  Uint32Array: 'typed-array/uint32-array',
  Float32Array: 'typed-array/float32-array',
  Float64Array: 'typed-array/float64-array',
  URL: 'url',
  URLSearchParams: 'url-search-params',
  structuredClone: 'structured-clone',
  queueMicrotask: 'queue-microtask',
  parseInt: 'parse-int',
  parseFloat: 'parse-float',
  atob: 'atob',
  btoa: 'btoa',
  escape: 'escape',
  unescape: 'unescape',
  setTimeout: 'set-timeout',
  setInterval: 'set-interval',
  setImmediate: 'set-immediate',
  clearImmediate: 'clear-immediate',
};

const errorNames = new Set([
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);
const proposalNames: Record<string, string> = {
  Observable: 'observable',
  compositeKey: 'composite-key',
  compositeSymbol: 'composite-symbol',
};

// Audited against core-js-pure 3.51.0 public entry points.
export function resolvePolyfill(
  name: string,
): { entry: string; importName: string } | undefined {
  // The error entry exports a namespace of constructors.
  if (errorNames.has(name))
    return { entry: 'core-js-pure/actual/error', importName: name };
  if (Object.hasOwn(proposalNames, name))
    return {
      entry: 'core-js-pure/full/' + proposalNames[name],
      importName: 'default',
    };
  if (Object.hasOwn(actualNames, name))
    return {
      entry: 'core-js-pure/actual/' + actualNames[name],
      importName: 'default',
    };
}

export function resolvePolyfillEntries(names: readonly string[], root = '') {
  const entries = new Set<string>();
  for (const name of names) {
    const polyfill = resolvePolyfill(name);
    if (polyfill) entries.add(polyfill.entry);
  }
  if (!entries.size) return [];
  const require = createRequire(path.resolve(root, 'package.json'));
  for (const entry of entries) {
    try {
      require.resolve(entry);
    } catch (cause) {
      throw new Error(
        `[plugin-monkey] Cannot resolve ${entry} from the project. Install core-js-pure with: pnpm add core-js-pure`,
        { cause },
      );
    }
  }
  return [...entries];
}
