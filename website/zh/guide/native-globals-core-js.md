# core-js-pure 入口核对

本次核对针对项目测试依赖 **core-js-pure 3.51.0**，不代表未来版本自动获得相同结论。

核对范围包括 `es`、`stable`、`actual`、`full` 的公开入口目录，以及构造函数子入口和类型化数组子入口。四层分别包含 459、479、509、631 个 JavaScript 入口文件；`actual` 有 48 个顶层入口族，`full` 有 52 个。方法、实例方法、聚合入口不单独当作全局变量。当前映射覆盖 **52 个名称、46 个不同入口**。

判断依据是公开入口的源码、独立 Node 进程中的导出形态，以及新增映射在浏览器开发预构建和生产压缩后的行为。这里的“可替换”指提供对应构造函数、函数或完整方法命名空间，不保证对象身份、属性描述符、执行环境和原生对象完全一致。

## actual 默认导出

下表路径均相对于 `core-js-pure/actual/`。这些名称使用默认导出。

| 全局名称             | 入口                            |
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

`JSON` 和 `Reflect` 覆盖对应原生对象的方法，但此版本的 pure 导出没有原生 `Symbol.toStringTag`，`Object.prototype.toString.call()` 的结果可能不同。

`globalThis`、`self` 返回当前执行环境的全局对象，不创建独立环境。类型化数组及 `regexp/constructor` 入口直接引用当前环境已有的构造函数；它们并不能恢复被页面替换的构造函数。需要独立浏览器引用时使用 `nativeGlobalsSource: 'iframe'`。

## actual 具名导出

`core-js-pure/actual/error` 的默认导出是包含多个构造函数的对象。以下名称必须读取其同名属性，而不能直接使用默认导出：

`Error`、`EvalError`、`RangeError`、`ReferenceError`、`SyntaxError`、`TypeError`、`URIError`。

插件为它们生成具名再导出，由 Vite 处理 CommonJS 互操作。同一个入口在 `optimizeDeps.include` 中只添加一次。

## 仅 full 提供的全局名称

这三个入口属于早期提案。只有在 `nativeGlobals` 中显式配置相应名称，才会引入对应的 `full` 入口；其他名称继续使用 `actual`。

| 全局名称        | 完整入口                           |
| --------------- | ---------------------------------- |
| Observable      | core-js-pure/full/observable       |
| compositeKey    | core-js-pure/full/composite-key    |
| compositeSymbol | core-js-pure/full/composite-symbol |

## 不作为完整全局对象导入的入口

| 入口族                                         | 核对结果                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| array、object、string、date、function          | 导出方法集合，不是对应的完整可调用构造函数                                                       |
| regexp/index                                   | 不能替换构造函数；使用已映射的 regexp/constructor 子入口                                         |
| array-buffer、data-view                        | pure 版本相应构造模块为空，公开入口导出 `undefined`；ArrayBuffer 的 constructor 子入口也不能解决 |
| math                                           | 只包含部分方法，缺少 `abs`、`floor`、`max`、常量等原生成员                                       |
| full/bigint                                    | 提供 `range` 等方法的命名空间，不是 BigInt 构造入口                                              |
| dom-collections、instance                      | DOM 集合方法和实例方法分发入口，不对应同名全局对象                                               |
| get-iterator、get-iterator-method、is-iterable | core-js 工具函数，不是标准或相应提案定义的全局变量                                               |
| typed-array/index                              | 聚合入口；逐个类型使用上表中的专用入口，不将整个导出当作 TypedArray                              |
| index、stage、proposals                        | 特性聚合入口，不对应单个全局变量                                                                 |

`actual/error` 中的 `WebAssembly` 只包含错误构造函数等相关成员，不能代替整个 `WebAssembly` 对象。不能通过 `global-this` 导出的宿主对象，将它的所有属性都视为 core-js 提供的替代实现。

其他名称，例如 `console`、`XMLHttpRequest`、`fetch`、`Boolean`、`BigInt`、`Proxy`、`WeakRef`、`FinalizationRegistry` 和未提供专用入口的类型化数组，继续从共享 iframe 获取。

公开入口层级见 [core-js 3.51.0 官方说明](https://github.com/zloirock/core-js/blob/v3.51.0/README.md#commonjs-api)。目录清单、映射导出形态及命名空间方法覆盖由项目的 `core-js-entries.test.ts` 验证。
