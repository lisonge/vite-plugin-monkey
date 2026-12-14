# 从 8.x 迁移到 9.x

9.x 是不兼容升级，无旧字段别名、自动转换或专用迁移提示。未支持的参数统一按未知参数报错。Vite 自身的 server/build 配置仍正常使用。

## 参数对照

| 8.x 参数                                  | 9.x 替代                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| entry                                     | entry，相对 Vite root                                                    |
| userscript                                | userscript 对象                                                          |
| userscript.grant + build.autoGrant: true  | 省略 grant 自动检测，追加权限用 `grant: (grants) => [...grants, ...extra]` |
| userscript.grant + build.autoGrant: false | userscript.grant: Grant[]，删除 build.autoGrant                          |
| userscript.grant: 'none'                  | 保留                                                                     |
| server.open                               | Vite 的 server.open（插件外），默认 false                                |
| server.prefix                             | devNamePrefix，字符串前缀，空字符串禁用                                  |
| build.fileName                            | scriptFile，仅字符串                                                     |
| build.metaFileName                        | [metaFile](./configuration#元数据文件名)，布尔值、字符串或同步回调 `(scriptFile: string) => string` |
| build.assetsBaseUrl                       | assetPublicPath: 'https://…/'                                            |
| build.externalGlobals                     | 顶层 externalGlobals，值为 `{ global, url }`                             |
| build.externalResource                    | 顶层 externalResources，值为 `{ loader, url, name? }`                    |
| build.cssSideEffects                      | cssInject，接受函数或可调用的 JavaScript 表达式字符串                    |
| generate                                  | `transformMetadata({ target, entries })`                                 |
| align / format.align                      | 默认自动对齐，自定义排版时返回完整注释字符串                              |
| styleImport                               | 删除，?style 始终可用                                                    |
| clientAlias                               | 删除，运行时统一使用 $                                                   |
| server.mountGmApi                         | 删除。直接使用 GM API 可启用顶层 [`autoImportGmApi: true`](./gm-api#auto-import)，页面 `window` 不会挂载 API |

## 新配置

此前 9.x 开发版的 `dev`、`output`、`assets` 和 `css` 分组已铺平，不保留别名：

| 原字段              | 根配置字段        |
| ------------------- | ----------------- |
| `dev.namePrefix`    | `devNamePrefix`   |
| `output.script`     | `scriptFile`      |
| `output.meta`       | `metaFile`        |
| `assets.publicPath` | `assetPublicPath` |
| `css.inject`        | `cssInject`       |

旧分组按未知参数报错。公开的 `DevOptions`、`OutputOptions`、`AssetsOptions`、`CssOptions` 类型已移除。需要字段类型时使用 `MonkeyOptions` 的索引类型，CSS 注入函数或表达式也可使用 `CssInject`。

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';
monkey({
  entry: 'src/main.ts',
  userscript: { name: 'Example', match: ['https://www.google.com/*'] },
  devNamePrefix: '',
  scriptFile: 'example.user.js',
  metaFile: true,
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
    },
  },
});
```

## 权限和开发

通过 [`userscript.grant`](./configuration#grants) 配置权限。原来使用 `build.autoGrant: true` 并指定额外权限时，删除 `build.autoGrant`，将额外权限放进同步回调。

```ts
monkey({
  entry: 'src/main.ts',
  userscript: {
    grant: (grants) => [...grants, 'GM_notification'],
  },
});
```

| 值     | 生产                                  | 开发           |
| ------ | ------------------------------------- | -------------- |
| 省略   | 自动检测                              | 全部支持的权限 |
| 'none' | @grant none，若代码需要权限则构建报错 | @grant none    |
| 数组   | 严格使用完整列表                      | 同一列表       |
| []     | 不输出 grant                          | 不输出 grant   |
| 函数   | 传入检测结果和资源加载所需权限        | 传入全部支持的权限 |

回调必须同步返回 `'none'` 或完整的 `Grant[]`，插件会去重并排序。此前 9.x 开发版的 `additional` 也可以迁移到上述回调。

此前 9.x 开发版的 permissions、dev.permissions 和相关 Permissions 类型已删除，也不提供 dev.grant。原 detect 配置改为省略 grant，explicit.grants 移到 userscript.grant，none 改为 userscript.grant: 'none'。$extra 继续禁止设置 grant。修改开发权限后重新安装开发脚本。

devNamePrefix 直接加在原名称前，旧 prefix 的布尔值和函数需转换为最终字符串。

开发服务的内部路径统一使用 `/__monkey-` 前缀，沙箱桥接键使用 `__monkey-sandbox-<项目哈希>`。从此前开发版升级后，需要重新安装开发脚本并刷新页面。

`$` 的公开导出 `monkeyWindow` 更名为 `userWindow`，类型 `MonkeyWindow` 更名为 `UserWindow`，不保留旧别名。请同步修改显式导入和自定义自动导入配置；`gmAutoImportPreset()` 已使用新名称。`userWindow` 仍指向用户脚本沙箱中的窗口，`unsafeWindow` 仍指向宿主页面窗口。

## 动态元数据

userscript 只接受对象。动态或异步逻辑放在 Vite 的 defineConfig 中：

```ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig(({ command, mode }) => ({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        description: command === 'serve' ? 'Development' : mode,
        match: ['https://www.google.com/*'],
      },
    }),
  ],
}));
```

旧版 `generate({ mode, userscript })` 改用 [`transformMetadata({ target, entries })`](./configuration#transform-metadata)。`target` 保留 `serve`、`build`、`meta`，新增 watch 安装壳的 `local`。原来的注释字符串换成了排版前的条目数组。每次重建都会重新调用回调，必须返回条目数组或完整注释字符串。

例如，原来使用 `align: false` 的项目可按单个空格拼接字段。

```ts
monkey({
  entry: 'src/main.ts',
  transformMetadata({ entries }) {
    return [
      '// ==UserScript==',
      ...entries.map((entry) => '// @' + entry.join(' ').trimEnd()),
      '// ==/UserScript==',
    ].join('\n');
  },
});
```

## 依赖和 CSS

全局依赖移到顶层 `externalGlobals`，字符串/元组改为 `{ global, url }`。global 仅接受标识符或点分路径，不接受表达式。url 接受单个 URL、解析函数或它们的数组；数组按顺序输出 @require，手动 userscript.require 可配 `url: []`。此前开发版的 `urls` 字段改为 `url`。

此前 9.x 开发版的 `dependencies` 配置和 `Dependency` 联合类型已删除：全局库移入 `externalGlobals`，资源移入 `externalResources`，分别使用独立的 `GlobalDependency` 和 `ResourceDependency` 类型。旧 `kind`、`type` 字段不再使用。旧资源配置省略了 `loader` 的，需要明确补上加载方式。同一导入名称不能同时出现在两组配置中。

资源移到顶层 `externalResources`，配置为 `{ url, loader?, name? }`。loader 仅支持 `'css' | 'json' | 'raw' | 'url'`，显式配置优先；省略时从导入名中的 `?url` 或 `?raw` 推断，无法唯一确定时必须指定。文件扩展名不决定 loader。原有 loader 函数、代码字符串和 `{ entry: './src/loader.ts' }` 模块配置均已移除；需要额外处理时，用 `raw` 或 `url` 导入资源后在业务代码中处理。

旧 `cdn.jsdelivr('Vue', 'path')` 改为 `{ global: 'Vue', url: npmCdn.jsdelivr({ path: 'path' }) }`，放入 `externalGlobals`。资源写成 `{ loader: 'css', url: npmCdn.jsdelivr() }`，放入 `externalResources`。CDN helper 只负责生成 URL 解析函数；此前开发版 helper 参数中的 `global` 和 `loader` 移到外层依赖对象。旧 `cdn` 命名空间删除，其他 CDN 通过 `npmCdn.unpkg`、`npmCdn.jsdelivrFastly`、`npmCdn.cdnjs` 和 `npmCdn.npmmirror` 选择。

此前 9.x 开发版的默认调用和 `provider` 参数已移除：`npmCdn(options)` 改为选择具体 CDN 方法，如 `npmCdn.jsdelivr({ path })` 或 `npmCdn.unpkg()`。`npmCdn` 是普通对象，不能直接调用。

各个 CDN 方法只接受可选的 `{ path }`，传空对象或无参数调用也返回 URL 解析函数。将返回的函数填入依赖对象的 `url` 字段。追加 `@require` 时，将全局依赖的 `url` 配置为数组，见[依赖说明](./notes#mixed-iife-and-umd-at-require)。

`externalImports` 的每一项统一使用 `{ url, resource? }`。从此前开发版升级时，将原来直接填写的 URL 字符串或解析函数移到 `url` 字段，例如 `externalImports: { vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) } }`。构建时，插件将静态导入、重新导出和动态导入映射到远程 ESM。静态依赖就绪后才执行所在模块，动态导入保持按需加载。开发仍使用本地依赖。

省略 CDN 方法参数中的 `path` 时，默认文件改为构建阶段通过 Vite 的 `createIdResolver` 解析，遵循 alias、浏览器导出条件和 `mainFields`，不再使用 Node 入口或回退读取未导出的私有文件。需要 npm 镜像上的私有文件时，显式填写相对于 npm 包根目录的 `path`；cdnjs 的路径相对于其库版本目录。`global` 依赖通常仍需指定 UMD/IIFE 文件路径。

assetPublicPath 是托管完整输出目录的绝对 HTTP(S) URL，默认内联。

将 8.x 的 `build.cssSideEffects` 移到顶层 `cssInject`。可以沿用箭头函数、`function` 表达式或可调用的表达式字符串。使用方法简写时，需改为 `cssInject: (css) => { … }`。函数会序列化到用户脚本中，不能捕获配置文件中的变量。此前 9.x 开发版的四个模式值已移除。

| 旧值 | 新写法 |
| --- | --- |
| `'auto'` | 省略 `cssInject`，默认优先使用 `GM_addStyle`，不可用时通过 DOM 注入 |
| `'gm'` | `cssInject: 'GM_addStyle'` |
| `'dom'` | 使用[配置参考](./configuration#css-与运行时)中的 DOM 注入函数 |
| `false` | `cssInject: () => {}` |

## Worker 构建

主脚本与 Worker 的模块执行边界、异步循环限制和 `import.meta` 用法见[模块产物](./configuration#module-output)。

生产 Worker 按模块图选择执行路径：单个 JS 分块且依赖可由原生模块加载时，使用 Module Worker 执行原生 ESM，保留导出、live bindings、顶层 await、`import.meta` 和运行时 URL 动态导入；多分块使用 Classic Worker + 内部模块注册表，支持分包和循环依赖。单文件函数包装路径已移除。单分块的 HTTP(S) 外部模块、配置的缓存 ESM 和资源文件也可使用原生路径，缓存依赖的静态和动态导入共享实例，动态加载仍按需发生。

执行路径与代码内嵌或 `@resource` 分发方式独立。插件接管中间构建格式，无需配置 `worker.format`。入口支持 `?worker`、`?worker&inline` 和静态 `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`。符合 Vite 原生内嵌包装条件的 `?worker&inline` 保留无启动桥接的快速路径，其他 Worker 通过桥接排队启动期间的消息。原生内嵌快速路径不提供额外缓冲，异步初始化后才安装消息监听器时需自行协调发送时机。

省略 `assetPublicPath` 时 内嵌模块和资源；resource 模式将 Worker 分块及内部图片/WASM 注册为 `@resource`，发布时上传全部产物。父级脚本读取资源，再经每个实例独立的消息端口传给 Worker，由 Worker 创建本地 Blob URL。使用显式 userscript.grant 数组时需包含 `GM_getResourceURL`。无需在 Worker 内导入 GM API。

`?worker&inline` 内嵌 Worker 代码图，内部资源仍遵循 assetPublicPath 的设置。Worker 的资源命名可通过 `worker.rolldownOptions.output` 设置，默认平铺。生产 `SharedWorker`、`?worker&url` 和嵌套 Worker 暂不支持，构建时明确报错。开发仍使用 Vite 原生模块服务。

## GM 类型入口

使用 [`autoImportGmApi: true`](./gm-api#auto-import) 直接访问全局变量时，将类型入口从 `vite-plugin-monkey/client` 换成 `vite-plugin-monkey/global`。同时加载两者会产生重复的补全建议。

显式从 `$` 导入时，使用 `vite-plugin-monkey/client` 加载全量 API 声明，包括 `GM`、同步 `GM_*` 导出、`userWindow` 和 `unsafeWindow`：

```json
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-monkey/client"]
  }
}
```

该入口仅提供类型，不可运行时导入。此前使用管理器专用声明路径的项目也改为上述统一入口。管理器差异通过从 `$` 导入的 `TampermonkeyGM`、`ViolentmonkeyGM`、`GreasemonkeyGM` 及对应的 `*Info`、`*Window` 具名类型表达。`GM.info` 通过 `scriptHandler` 区分管理器，专属字段不再混为可选字段。插件不补齐管理器缺失的 API。

`gmAutoImportPreset()` 现在无需参数，覆盖 `$` 的全部运行时导出。此前使用管理器专用预设或传入 `manager` 的项目，统一改用 `gmAutoImportPreset()`。

## 不再支持

插件 server/build 分组、函数式输出文件名、format、align、styleImport、clientAlias、mountGmApi、字符串式 generate、旧 CDN 元组、资源 loader 函数均已移除。bundled dev 不支持，开发使用普通 Vite 模块服务。

此前 9.x 开发中的 grants、externals、styles、hooks、output.fileName、output.metaFile、output.assets、output.metadata.align 和 dev.open 也已删除，见[配置参考](./configuration)。桥接协议已更新，升级后重新安装开发脚本；缺失、版本或项目不匹配会报错，不回退到宿主页面。

resource 模式默认使用 `[name]-[hash][extname]` 将资源平铺到输出目录。只需将 `assetPublicPath` 设置为 GitHub Release 下载目录（例如 `https://github.com/OWNER/REPO/releases/download/v1.0.0/`），然后把脚本与资源分别上传到该 Release。用户设置的 `build.rolldownOptions.output.assetFileNames` 优先，包括字符串和函数；自定义目录时需确保托管地址与输出路径一致。

## 公共导出迁移

| 旧导出                               | 新 API                                                         |
| ------------------------------------ | -------------------------------------------------------------- |
| MonkeyOption                         | MonkeyOptions                                                  |
| util.dataUrl(code / fn, ...args)     | scriptDataUrl(code / fn, ...args)                              |
| util.unimportPreset                  | gmAutoImportPreset()                                           |
| util.unimportPresets.tampermonkey 等 | gmAutoImportPreset()                                           |
| cdn.jsdelivr(global, path)           | { global, url: npmCdn.jsdelivr({ path }) }                     |
| cdn.unpkg(global, path)              | { global, url: npmCdn.unpkg({ path }) }                        |
| cdn.jsdelivrFastly(global, path)     | { global, url: npmCdn.jsdelivrFastly({ path }) }               |
| cdn.cdnjs(global, path)              | { global, url: npmCdn.cdnjs({ path }) }                        |
| cdn.npmmirror(global, path)          | { global, url: npmCdn.npmmirror({ path }) }                    |
| URLResolver（开发版）                | DependencyUrl（字符串或函数）；DependencyUrlResolver（仅函数） |

这些 helper 均从 vite-plugin-monkey 根入口具名导入；旧 util、cdn 和类型别名不再导出。默认导出仍是 monkey。NpmCdnOptions 仅包含可选的 path 字段。`gmAutoImportPreset()` 的返回值类型为 GmAutoImportPreset。

scriptDataUrl 返回 JavaScript Data URL。函数重载会序列化函数和参数，函数不能捕获配置文件中的闭包变量；所需数据必须显式作为参数传入。

函数参数支持 JSON 可序列化值及顶层 `undefined`；后者保留参数位置、数量和默认参数语义。嵌套值遵循 JSON 序列化规则；函数、Symbol、BigInt 和循环引用会在生成时抛错。

## ?style 改为样式元素工厂

默认导出从单个 HTMLStyleElement 改为 createStyle 函数，不保留旧返回值兼容：

```ts
// 旧写法
import style from './panel.css?style';
shadowRoot.append(style);

// 新写法
import createStyle from './panel.css?style';
shadowRoot.append(createStyle());
otherShadowRoot.append(createStyle());
```

每次调用创建独立元素，避免同一个 DOM 节点在多个挂载位置之间移动。导入模块本身不创建元素，也不自动挂载，不受 cssInject 控制。

开发模式更新所有工厂创建的元素；更新之后创建的元素使用最新 CSS。原有 cloneNode 重写已删除，需要支持热更新的副本时再次调用 createStyle()。原生 cloneNode() 副本保持浏览器默认行为，不自动跟随 CSS 更新。生产模式仅保留 CSS 与创建函数。

只需要字符串时继续使用 ?inline；普通 CSS 导入仍自动注入。

UserscriptFactory 和 UserscriptContext 已删除；此前 9.x 开发版的 userscript 函数配置需移到外层 defineConfig，插件不再传入 command、mode 或 package 上下文。需要显式使用包信息时，在配置文件中自行读取 package.json。

## 9.x 开发版配置精简

- 删除 dev.install.open 和 DevInstallOptions，改用插件外的 Vite server.open。
- 删除 assets.mode、InlineAssets、ResourceAssets 和 AssetsOptions；使用根配置 assetPublicPath，省略时内联，设置时使用资源模式。
- 内置 loader 从 { kind: 'builtin', name: 'raw' } 改为 'raw'，且资源依赖必须填写 loader。自定义模块 loader 及其 ModuleResourceLoader、ResourceLoaderContext、ResourceLoaderFunction 类型已删除，ResourceLoader 仅保留四种内置字符串。

旧字段不提供兼容转换，按未知参数处理。

## 类型收紧

运行时 API 行为不变，部分公共声明不再使用宽泛的 any：

- XMLHttpRequest 的 JSON 响应默认为 unknown；第三个泛型参数指定 JSON 结构，前两个参数仍分别是 responseType 和 context。例如 `GM_xmlhttpRequest<'json', undefined, { answer: number }>({ url, responseType: 'json', onload(event) { console.log(event.response.answer); } })`。异步和管理器专属请求类型使用相同参数顺序。该类型参数不执行运行时数据校验。
- 请求 context 的默认类型为 undefined，传入 context 时仍可自动推断。
- Cookie 错误回调、开放的元素属性值改为 unknown；访问其属性前需收窄类型。日志参数使用 unknown[]。
- urlchange 的添加和移除监听器共用 GmUrlChangeListener。
- GmAnyFuntion 使用参数元组和返回值泛型，例如 `GmAnyFuntion<[number], string>`，默认参数为 unknown[]、返回值为 unknown。

scriptDataUrl 保留函数参数检查，包括可选参数、默认参数和 rest 参数；模板内的 GM 类型引用不会生成运行时导入。
