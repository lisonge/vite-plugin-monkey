import { parseSync } from 'vite';
import type { MonkeyOptions } from '../config/types.ts';

export const nativeGlobalsId = 'virtual:monkey-native-globals';
export const resolvedNativeGlobalsId = '\0' + nativeGlobalsId;
export const nativeGlobalsBootstrapId = nativeGlobalsId + '-bootstrap';

const coreJsNames = {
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
} as const;

const errorNames = new Set([
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);
const proposalNames = {
  Observable: 'observable',
  compositeKey: 'composite-key',
  compositeSymbol: 'composite-symbol',
} as const;

// Audited against core-js-pure 3.51.0 public entry points. Error entries export
// a namespace; selecting its property preserves the callable constructor.
export function coreJsEntry(name: string): string | undefined {
  if (errorNames.has(name)) return 'core-js-pure/actual/error';
  if (Object.hasOwn(proposalNames, name))
    return (
      'core-js-pure/full/' + proposalNames[name as keyof typeof proposalNames]
    );
  if (!Object.hasOwn(coreJsNames, name)) return;
  return 'core-js-pure/actual/' + coreJsNames[name as keyof typeof coreJsNames];
}

export function coreJsExport(name: string): string {
  return errorNames.has(name) ? name : 'default';
}

export function validateNativeGlobals(input: MonkeyOptions) {
  if (
    input.nativeGlobalsSource !== undefined &&
    !['iframe', 'core-js-pure'].includes(input.nativeGlobalsSource)
  )
    throw new Error('[plugin-monkey] Invalid nativeGlobalsSource');
  if (input.nativeGlobals === undefined) return;
  if (!Array.isArray(input.nativeGlobals))
    throw new Error('[plugin-monkey] nativeGlobals must be a string array');
  for (const name of input.nativeGlobals) {
    if (
      typeof name !== 'string' ||
      !/^[A-Za-z_$][\w$]*$/.test(name) ||
      parseSync('binding.js', `let ${name};`, { sourceType: 'module' }).errors
        .length
    )
      throw new Error('[plugin-monkey] Invalid nativeGlobals name: ' + name);
  }
}
