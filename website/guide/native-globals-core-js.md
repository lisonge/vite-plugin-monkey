# core-js-pure entry audit

This audit applies to the test dependency **core-js-pure 3.51.0**, not automatically to future versions.

The public `es`, `stable`, `actual`, and `full` trees contain 459, 479, 509, and 631 JavaScript entry files respectively. The audit accounts for all 48 top-level `actual` families and 52 `full` families, including constructor and typed-array subentries. Method and aggregate entry points are not treated as separate globals. The resulting mapping contains **52 names using 46 distinct entry points**.

Evidence includes entry-point source, exports inspected in separate Node processes, and browser tests of the added mappings in development prebundling and minified production output. A replacement supplies the corresponding callable constructor, function, or complete method namespace; native identity, descriptors, and realm are not guaranteed.

## Default exports from actual

All paths below are relative to `core-js-pure/actual/`.

| Global               | Entry                           |
| -------------------- | ------------------------------- |
| Map                  | map                             |
| Set                  | set                             |
| WeakMap              | weak-map                        |
| WeakSet              | weak-set                        |
| Promise              | promise                         |
| Symbol               | symbol                          |
| Number               | number                          |
| RegExp               | regexp/constructor              |
| JSON                 | json                            |
| Reflect              | reflect                         |
| globalThis           | global-this                     |
| self                 | self                            |
| AggregateError       | aggregate-error                 |
| SuppressedError      | suppressed-error                |
| DOMException         | dom-exception                   |
| Iterator             | iterator                        |
| AsyncIterator        | async-iterator                  |
| DisposableStack      | disposable-stack                |
| AsyncDisposableStack | async-disposable-stack          |
| Int8Array            | typed-array/int8-array          |
| Uint8Array           | typed-array/uint8-array         |
| Uint8ClampedArray    | typed-array/uint8-clamped-array |
| Int16Array           | typed-array/int16-array         |
| Uint16Array          | typed-array/uint16-array        |
| Int32Array           | typed-array/int32-array         |
| Uint32Array          | typed-array/uint32-array        |
| Float32Array         | typed-array/float32-array       |
| Float64Array         | typed-array/float64-array       |
| URL                  | url                             |
| URLSearchParams      | url-search-params               |
| structuredClone      | structured-clone                |
| queueMicrotask       | queue-microtask                 |
| parseInt             | parse-int                       |
| parseFloat           | parse-float                     |
| atob                 | atob                            |
| btoa                 | btoa                            |
| escape               | escape                          |
| unescape             | unescape                        |
| setTimeout           | set-timeout                     |
| setInterval          | set-interval                    |
| setImmediate         | set-immediate                   |
| clearImmediate       | clear-immediate                 |

The JSON and Reflect namespaces provide the native methods, but lack the native `Symbol.toStringTag` in this version. `Object.prototype.toString.call()` can therefore differ.

The globalThis and self entries return the current realm's global object. Typed-array entries and regexp/constructor directly reference existing constructors; they cannot recover a constructor replaced by the host page. Use `nativeGlobalsSource: 'iframe'` when a separate browser reference is required.

## Named exports from actual

The default export of `core-js-pure/actual/error` is a namespace. The plugin selects these constructor properties by name:

`Error`, `EvalError`, `RangeError`, `ReferenceError`, `SyntaxError`, `TypeError`, `URIError`.

Vite handles the named re-exports' CommonJS interop. The shared entry is added to `optimizeDeps.include` only once.

## Globals available only in full

These are early-stage proposals. Each `full` entry is imported only when its corresponding name is explicitly configured; other names continue using `actual`.

| Global          | Entry                              |
| --------------- | ---------------------------------- |
| Observable      | core-js-pure/full/observable       |
| compositeKey    | core-js-pure/full/composite-key    |
| compositeSymbol | core-js-pure/full/composite-symbol |

## Entries that cannot replace a complete global

| Family                                         | Finding                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| array, object, string, date, function          | Method namespaces, not complete callable constructors                                                                           |
| regexp/index                                   | Not a constructor replacement; the mapped regexp/constructor subentry supplies the constructor                                  |
| array-buffer, data-view                        | Their pure constructor modules are empty and public exports are undefined; ArrayBuffer's constructor subentry does not fix this |
| math                                           | Partial namespace, missing native methods such as abs, floor, max, and constants                                                |
| full/bigint                                    | A namespace containing methods such as range, not a BigInt constructor entry                                                    |
| dom-collections, instance                      | Collection methods and instance-method dispatch, not corresponding global objects                                               |
| get-iterator, get-iterator-method, is-iterable | Library helpers rather than standard or proposed globals                                                                        |
| typed-array/index                              | Aggregate entry; individual types use their dedicated entries above                                                             |
| index, stage, proposals                        | Feature aggregates, not individual globals                                                                                      |

The WebAssembly property of `actual/error` supplies error-related members, not the complete WebAssembly namespace. Properties of the host object exported by `global-this` are not automatically core-js replacements.

Other names, including console, XMLHttpRequest, fetch, Boolean, BigInt, Proxy, WeakRef, FinalizationRegistry, and typed arrays without dedicated entries, continue to use the shared iframe.

See the [versioned official API documentation](https://github.com/zloirock/core-js/blob/v3.51.0/README.md#commonjs-api). The repository's `core-js-entries.test.ts` checks entry-family coverage, mapped export shapes, and namespace method coverage.
