# 配置

9.x 不保留旧 API 兼容，未知参数直接报错。端口、HMR、target、minify、outDir 等仍使用 Vite 配置。

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';
monkey({
  entry: 'src/main.ts',
  userscript: { name: 'Example', match: ['https://www.google.com/*'] },
  devNamePrefix: '[dev] ',
  scriptFile: 'example.user.js',
  metaFile: true,
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
    },
  },
  externalResources: {
    'normalize.css': { loader: 'css', url: npmCdn.jsdelivr() },
  },
});
```

| 参数                | 含义与默认值                                                 |
| ------------------- | ------------------------------------------------------------ |
| entry               | 必填，相对 Vite root 的入口文件                              |
| userscript          | 元数据对象，grant 支持 none、权限数组或同步函数              |
| transformMetadata   | 按输出目标修改元数据条目或返回完整注释                       |
| devNamePrefix       | 默认 '[dev] '；空字符串禁用前缀                              |
| scriptFile          | 包名加 .user.js；作用域包名的 / 转为 -                       |
| metaFile            | 默认不生成独立元数据文件，支持布尔值、文件名或回调           |
| assetPublicPath     | 省略 assetPublicPath 时内联；设置后使用 @resource            |
| externalGlobals     | 通过 @require 加载的全局库，仅生产生效                       |
| externalResources   | 通过 @resource 加载的资源，仅生产生效                        |
| externalImports     | 构建时将静态和动态导入映射到 ESM URL                         |
| cssInject           | 函数或可调用的 JS 表达式字符串，默认优先使用 GM_addStyle     |
| autoImportGmApi     | [自动从 `$` 导入 GM API](./gm-api#auto-import)，默认 `false` |
| nativeGlobals       | 需要替换未绑定引用的变量名列表；默认 `[]`                    |
| nativeGlobalsSource | `'iframe'`（默认）或 `'polyfill'`                            |

输出文件名必须位于 outDir 内。公开配置对象具有具名类型，可从 vite-plugin-monkey 导入。

开发入口 URL 保留文件路径中的空格、Unicode 和 `%`。Vite root 外的入口使用 `/@fs/`，仍受 `server.fs.allow` 限制。Vite 的模块加载器目前不支持源码文件名中的 `#`，即使 URL 已编码为 `%23` 也无法加载。

## 元数据文件名

省略 `metaFile` 或设为 `false` 时，插件不生成独立的元数据文件。设为 `true` 时，插件自动推导 `.meta.js` 文件名。传入字符串可直接指定文件名。

也可以传入同步回调 `(scriptFile: string) => string` 来自定义文件名。回调接收相对于 `outDir` 的完整脚本文件名，包含子目录和扩展名。插件每次解析配置时调用一次回调，watch 模式下重新构建会复用返回值。

```ts
monkey({
  entry: 'src/main.ts',
  scriptFile: 'scripts/example.user.js',
  metaFile: (file) => file.replace(/\.user\.js$/, '.update.js'),
});
```

上例生成 `scripts/example.user.js` 和 `scripts/example.update.js`。如果省略 `scriptFile` 且包名为 `@foo/bar`，回调会收到 `foo-bar.user.js`，并返回 `foo-bar.update.js`。

回调必须返回非空字符串，表示相对于 `outDir` 的文件名。输出路径必须位于 `outDir` 内，且不能与 `scriptFile` 相同。

## 原生全局对象

一些宿主网站会覆盖 `Map` 等内建对象，导致 Vite client 或应用依赖无法运行。可以配置需要使用独立实现的变量名：

```ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: ['Map', 'Set', 'console', 'XMLHttpRequest'],
});
```

默认的 `nativeGlobalsSource: 'iframe'` 从一个共享的隐藏同源 iframe 获取这些值，没有固定名称白名单。iframe 会保留在文档中，以保证 XHR 等 API 可用；`fetch` 等 Window 方法会绑定到所属窗口，构造函数保留原型。Worker 使用自身的全局对象。对象来自不同的执行环境，跨环境的 `instanceof` 判断可能不同。配置 `window`、`document`、`location` 等名称时，得到的是子窗口对应的对象；子窗口不存在的属性仍为 `undefined`。

开发和生产模式都会从共享虚拟模块注入一行具名导入，只包含存在未绑定引用的名字。本地声明（包括 `class Map {}`）、导入和参数保留原有作用域；`window.Map` 等属性访问不会被改写，也不会替换宿主页面的全局对象。开发模式同时处理 Vite client 和预构建依赖；生产模式在模块加载器启动前初始化替换对象。

设置 `nativeGlobalsSource: 'polyfill'` 后，插件会为每个名称优先选择兼容实现，没有合适映射时回退到共享 iframe。当前的兼容实现由 `core-js-pure` 提供。如果配置的名称中有对应映射，请在项目中安装该包。

```sh
pnpm add core-js-pure
```

```ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: ['Map', 'Set', 'console', 'XMLHttpRequest', 'fetch'],
  nativeGlobalsSource: 'polyfill',
});
```

上例中的 `Map` 和 `Set` 来自 `core-js-pure`，`console`、`XMLHttpRequest` 和 `fetch` 来自同一个 iframe。`Object`、`Array`、`String` 等入口只导出方法集合，无法替换完整构造函数，因此也从 iframe 获取。如果所有名称都有映射，插件就不会创建 iframe。如果所有名称都从 iframe 获取，则无需安装 `core-js-pure`。

如果名称已有映射但无法解析对应入口，插件会报错并提示安装命令，不会自动安装依赖。插件负责 CommonJS 转换，并向 `optimizeDeps.include` 追加实际使用的 `core-js-pure` 入口、保留已有配置并去重。如果 `optimizeDeps.exclude` 排除了所需依赖，也会报错。

core-js-pure 是兼容实现，可能复用环境已有的原生能力，不等同于新的浏览器执行环境。它及其开发预构建共享辅助代码不参与变量注入，以避免初始化循环。

当前已核对 core-js-pure 3.51.0 的公开入口，映射覆盖 52 个名称，包括 Error 系列的具名构造函数、RegExp、JSON、Reflect、globalThis、self。显式配置 Observable、compositeKey、compositeSymbol 时使用对应的 `full` 早期提案入口。完整映射、排除原因和行为差异见 [core-js-pure 入口核对](./native-globals-core-js)。

## 动态元数据

`userscript` 只接受对象。需要根据 Vite 的构建模式设置初始字段时，可以在 `defineConfig` 中计算。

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

插件从包信息填充默认值，`.user.js` 与 `.meta.js` 默认共用元数据。`$extra` 可添加自定义字段，但不能设置 `grant`。

### 自定义元数据输出 {#transform-metadata}

插件补齐默认值、收集权限和依赖并排序后，为每个输出单独调用 `transformMetadata({ target, entries })`。例如，下面的配置只在 `.meta.js` 中过滤资源声明，只在正式脚本中追加 `@custom hello`。

```ts
monkey({
  entry: 'src/main.ts',
  metaFile: true,
  transformMetadata({ target, entries }) {
    if (target === 'meta') {
      return entries.filter(([key]) => key !== 'resource');
    }
    if (target === 'build') return [...entries, ['custom', 'hello']];
    return entries;
  },
});
```

`entries` 是独立的 `MetadataEntry[]`。每个条目为 `[key, ...values]`，键不含 `@`，所有元素都是未排版的字符串。例如 `['noframes']`、`['name:zh-CN', '示例']`、`['resource', 'logo', url]`。同名字段可重复出现。

| `target` | 输出                                                           |
| -------- | -------------------------------------------------------------- |
| `serve`  | 开发安装脚本，名称已应用 `devNamePrefix`                       |
| `build`  | 完整的 `.user.js`                                              |
| `meta`   | 启用 `metaFile` 时生成的独立元数据文件                         |
| `local`  | watch 写盘时生成的 `.local.user.js`，末尾已追加本地 `@require` |

回调支持同步或异步，必须返回 `MetadataEntry[]` 或字符串。返回数组时，插件保留返回顺序，自动对齐并添加注释边界。返回字符串时，请自行包含 `// ==UserScript==` 和 `// ==/UserScript==`。原地修改后也要 `return entries`。

watch 重建会重新调用回调，不会重新计算 Vite 配置。插件不会在转换后补回已删除的字段，请保留脚本所需的权限、依赖和本地安装壳最后一条 `@require`。

## 权限 {#grants}

省略 `userscript.grant` 时，生产构建自动检测静态 API 引用并加入资源加载所需的权限，开发安装脚本申请全部支持的权限。要在默认列表上追加权限，可以传入同步函数。

```ts
monkey({
  entry: 'src/main.ts',
  userscript: {
    grant: (grants) => [...grants, 'GM_notification'],
  },
});
```

回调接收默认权限列表的副本，签名为 `(grants: Grant[]) => GrantValue`，其中 `GrantValue` 为 `'none' | Grant[]`。每次构建（包括 watch 重建）调用一次，`.user.js`、`.meta.js` 和 `.local.user.js` 共享结果，之后才分别执行 `transformMetadata`。开发时每次生成安装脚本都会调用回调。

也可以直接配置以下值。直接配置和回调返回值遵循相同的输出规则。

- 权限数组是最终列表，插件会去重和排序。可以用 `grants.filter(...)` 移除检测到的权限。直接配置的数组和回调返回的数组都必须保留插件加载资源所需的权限，否则构建会报错。无需资源权限时，空数组表示不输出任何 `@grant`。
- `'none'` 输出 `@grant none`。生产构建检测到需要权限的 API 时会报错。例如，使用 `grant: (grants) => grants.length ? grants : 'none'` 可在未检测到权限时声明 `none`。

对于 `GM[key]`、`userWindow[key]` 这类动态访问，插件无法推断具体权限。省略配置时构建会报错。可以在同步回调中补上对应权限，或用数组指定完整列表。

修改开发权限后请重新安装开发脚本。`$extra` 不能设置 `grant`，也没有单独的 `dev.grant` 配置。

## 本地 watch 构建

运行 `pnpm exec vite build --watch` 时，插件自动在完整脚本旁生成本地安装壳，不需要新增配置。例如 `example.user.js` 对应 `example.local.user.js`。安装壳保留当前构建的元数据、权限、`@require` 和 `@resource`，并在最后添加完整产物的绝对文件 URL：

```js
// @require file:///C:/project/dist/example.user.js
```

在 Chrome/Edge 的扩展设置中允许脚本管理器访问文件网址，然后安装 `example.local.user.js`。可以在另一个终端运行 `pnpm exec vite preview`，从列表中选择安装壳，也可以通过管理器导入文件。[Tampermonkey 支持这种本地文件开发方式](https://www.tampermonkey.net/faq.php#Q402)。

修改源码后，watch 更新完整产物；刷新目标网页，让支持本地 `@require` 的管理器读取新代码。该流程不提供 HMR。权限、匹配规则或依赖资源声明变化后，需要重新安装生成的安装壳；移动项目或输出目录后也需要重新安装，因为引用使用绝对路径。

安装壳只在 watch 构建写入文件时生成，与完整脚本使用相同的名称和 namespace。完整脚本和 `.meta.js` 不会增加本地引用，普通 `vite build` 不生成安装壳。文件位置遵循 `scriptFile`、Vite 的 `build.outDir` 和输出目录覆盖配置。

## 依赖和资源

`externalGlobals` 将导入名称映射到 `GlobalDependency` 对象：`{ global, url }`。global 是标识符或点分路径。url 接受字符串、异步 URL 解析函数，或它们的数组；数组按顺序输出 @require，`url: []` 可配合手动 userscript.require。解析函数接收 `{ name, version, importName, resolveName }`。

`externalResources` 将导入名称映射到 `ResourceDependency` 对象：`{ url, loader?, name? }`。loader 支持 `'css' | 'json' | 'raw' | 'url'`，显式配置优先。省略时，根据导入名中的 `?url` 或 `?raw` 推断；没有这两种查询或同时包含两者时，需要指定 loader，不根据文件扩展名推断加载方式。URL 资源的 MIME 优先根据最终资源 URL 的文件路径推断，再使用解析到的包内路径或导入路径，无法识别时使用 `application/octet-stream`。需要自定义处理时，用 `raw` 或 `url` 导入资源后，在业务代码中处理。动态导入返回含 default 的模块命名空间，并复用缓存的 Promise。

`externalImports` 将导入名称映射到 `ImportDependency` 对象，格式为 `{ url, resource? }`。`url` 接受绝对 HTTP(S) URL 或同步、异步解析函数。解析函数接收 `{ name, version, importName, resolveName }`。构建时将静态导入、重新导出和动态导入映射到远程 ESM URL。静态依赖加载完成后才执行导入它的模块，并保留实时绑定；仅被懒加载分块使用的依赖不会在脚本启动时请求。动态导入保留原生调用。只匹配字符串字面量及不含表达式的模板字符串。开发模式使用本地依赖。默认由浏览器按需加载，不需要 global，也不添加 `@require`、`@resource` 或额外 GM 权限。本地动态导入仍使用内部模块注册表，Worker 中也支持相同映射。

```ts
monkey({
  entry: 'src/main.ts',
  externalImports: {
    vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) },
  },
});
// src/main.ts：静态和动态导入均使用配置的 URL
import { createApp } from 'vue';
const vue = await import('vue');
```

目标及其依赖必须是浏览器可直接加载的 ESM。插件不会打包或改写远程模块，加载受浏览器 CORS/CSP 约束。直接填写 URL 无需安装对应包；URL 函数会接收本地包的解析信息。

对于自包含的单文件 ESM，可以显式启用管理器资源缓存：

```ts
externalImports: {
  vue: {
    url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }),
    resource: true,
  },
},
```

省略 `resource` 或设置为 `false` 时，浏览器直接加载远程 URL。设置 `resource: true` 后，插件会生成 `@resource`。管理器在安装或更新时获取文件，运行时从缓存读取并通过 JavaScript Blob 模块执行。动态导入仍延迟执行模块，但文件下载不再延迟到调用时。同一资源在同一运行上下文中复用加载 Promise 和模块实例，未使用的配置不会生成资源声明。

主脚本需要 `GM_getResourceText`；Worker 通过现有私有消息通道读取资源字节，需要主脚本的 `GM_getResourceURL`，并在 Worker 内创建模块 Blob。默认自动添加所需权限；显式 `userscript.grant` 必须包含对应权限，`grant: 'none'` 不兼容。开发模式仍使用本地包。

此模式不抓取或改写远程模块内容。请使用不含相对模块导入、也不依赖原始 CDN 地址定位资源的自包含 ESM；`import.meta.url` 会变成 Blob URL。Blob 模块加载仍受浏览器 CSP 和管理器环境约束。

三者都是顶层字段，同一导入名称不能出现在多组配置中。配置在构建时生效，包括 `build --watch`；开发使用本地依赖。原来的 `dependencies` 配置和 `Dependency` 联合类型已移除。

`npmCdn` 的各个方法只接受可选的 `{ path }`，始终返回 `DependencyUrlResolver`；支持空对象和无参数调用。将返回的函数填入依赖对象的 `url` 字段，在对应的依赖对象上配置 `global`、`loader` 或 `resource`。`externalImports` 和 `externalResources` 的 `url` 只接受单个值，`externalGlobals` 支持单个值或数组。通过 `jsdelivr`、`unpkg`、`jsdelivrFastly`、`cdnjs` 或 `npmmirror` 方法选择 CDN，`npmCdn` 对象本身不可调用。cdnjs 的 `path` 相对于其库版本目录，可能与 npm 包目录不同，见 [CDN 配置](./cdn-and-minification)。

省略 `path` 时，在构建阶段使用 Vite 的 `createIdResolver`，遵循当前环境的 alias、导出条件和 `mainFields`。显式 `path` 相对于 npm 包根目录，无需列在 `exports` 中或安装到本地。导入子模块时仍使用根包名称和已安装版本；alias 使用目标 npm 包的实际名称和版本，本地应用文件不能映射为 npm CDN URL。详见 [CDN 解析](./cdn-and-minification)。

`assetPublicPath: 'https://example.com/releases/v1/'` 将图片、字体、WASM 和 Worker 模块分块输出为 @resource。assetPublicPath 必须是无认证信息、查询和片段的绝对 HTTP(S) 目录 URL。发布脚本前上传资源；资源的 ?inline 和 ?raw 保持显式语义。

resource 模式默认使用 `[name]-[hash][extname]` 将资源平铺到输出目录。只需将 `assetPublicPath` 设置为 GitHub Release 下载目录（例如 `https://github.com/OWNER/REPO/releases/download/v1.0.0/`），然后把脚本与资源分别上传到该 Release。用户设置的 `build.rolldownOptions.output.assetFileNames` 优先，包括字符串和函数；自定义目录时需确保托管地址与输出路径一致。

自动生成的 `@resource` 名称统一使用以下前缀：

| 来源                                       | 名称                 | 示例                       |
| ------------------------------------------ | -------------------- | -------------------------- |
| `externalResources`                        | `resource:<导入名>`  | `resource:normalize.css`   |
| `externalImports` 的 `resource: true` 模式 | `import:<导入名>`    | `import:vue`               |
| 构建产物，包括 Worker 分块                 | `asset:<产物文件名>` | `asset:worker-AbCd1234.js` |

导入名保留 scope 和子路径，例如 `import:@vue/runtime-dom`。不同导入名即使指向同一 URL，也分别生成资源；资源导入还会分别创建模块实例。同一导入名在同一运行上下文中复用模块实例。前缀不会改变产物文件名或资源 URL。显式指定的 `externalResources.name` 和 `userscript.resource` 键名保持原样；手写 GM API 调用需要保留旧资源名时，可以显式设置 `name`。

## 模块产物 {#module-output}

主脚本的 JavaScript 保留 Vite 默认拆分行为。单 chunk 无导出和内部动态导入，且静态导入全部映射到已配置的全局变量或 HTTP(S) URL 时，直接使用函数包装。静态远程导入和真实顶层 await 使用 async 包装，只有动态远程导入时不需要 async 包装，其余模块图使用内部模块注册表。两条路径均不执行二次打包。

主脚本中的同步模块图在当前调用栈启动。共享异步依赖的导入者会等待它完成，无关分支可继续执行。内部模块注册表仍有一个已知限制：外部模块导入异步循环中已执行完的成员时，可能在整个循环完成前执行，也可能漏掉循环的失败。使用注册表的主脚本和 Worker 均受影响；原生 ESM Worker 由浏览器处理模块语义。运行时处理的是输出 chunk，无法恢复已经被 Vite 合并的模块边界。

主脚本和使用注册表的 Worker 在生产构建中残留的 `import.meta` 表达式会报错。请使用静态资源导入，或 Vite 能在构建时解析的 `new URL('./asset', import.meta.url)`。原生 ESM Worker 保留 `import.meta`，其中 `import.meta.url` 指向运行时的 Blob 模块，而非原始源码或托管文件。`import.meta.env` 遵循 Vite 的构建时替换。

## Worker

生产构建支持以下 Dedicated Worker 入口：

```ts
import TaskWorker from './worker.ts?worker';
import InlineTaskWorker from './worker.ts?worker&inline';

const worker = new TaskWorker({ name: 'task' });
const inlineWorker = new InlineTaskWorker();
const urlWorker = new Worker(new URL('./worker.ts', import.meta.url), {
  type: 'module',
});
```

生产 Worker 有两条执行路径，独立于代码内嵌或 `@resource` 分发方式：

- **原生 ESM**：单个 JS 分块且依赖可由原生模块加载时，使用 Module Worker。支持 HTTP(S) 外部模块、配置的缓存 ESM 和资源文件，保留导出、live bindings、顶层 await、`import.meta` 和运行时 URL 动态导入。不再使用单文件函数包装，也不会调用入口的默认导出。
- **内部模块注册表**：多分块模块图使用 Classic Worker 引导代码，每个实例拥有独立注册表。启动时读取全部代码块，本地动态导入仍延迟执行并缓存结果，循环依赖与 live bindings 可跨分块工作。

缓存 ESM 的静态依赖在入口执行前准备；仅动态导入的缓存依赖按需读取。同一依赖的静态和动态导入共享模块实例。构建时按实际需求加入注册器、资源 ESM 导入器和资源地址查询代码，辅助代码不挂到 Worker 全局对象。简单主脚本也会直接接入 Worker 创建函数，不会仅因使用 Worker 而加入注册表。

显式 `?worker&inline` 对符合 Vite 原生内嵌包装条件的自包含单分块保留快速路径，不注入注册器或资源桥接。这条路径不提供额外的启动消息缓冲，异步初始化后才安装消息监听器的代码需自行协调发送时机。其他 Worker 通过插件的启动桥接加载原生 ESM 或注册表模块。插件接管 Worker 的中间构建格式，`worker.format` 不决定运行时格式；Vite 的 Worker 插件和输出命名配置仍可使用。

| 资源模式         | Worker 代码                            | Worker 内部图片、字体、WASM            |
| ---------------- | -------------------------------------- | -------------------------------------- |
| `inline`（默认） | 完整模块图内嵌到用户脚本               | 内嵌资源                               |
| `resource`       | 模块分块输出为 `@resource`，启动时读取 | 输出为 `@resource`，入口执行前准备完成 |

`?worker&inline` 始终内嵌 Worker 模块图，其内部资源仍遵循 `assetPublicPath`；要生成包含全部资源的单文件，使用默认的 inline 模式。resource 模式发布时需同时上传全部 Worker 分块和内部资源。Worker 输出命名使用 `worker.rolldownOptions.output`，转换后保留 Vite 的文件名，包括目录、哈希和扩展名；默认资源输出平铺。

父级用户脚本通过 `GM_getResourceURL` 读取资源字节，再经每个 Worker 独立的 `MessageChannel` 传递。Worker 在自己的上下文中创建 Blob URL，无需访问 GM API，也不会直接使用脚本沙箱创建的 Blob URL。静态资源导入、`?url`、`new URL('./asset', import.meta.url)` 和 WASM `?init` 均可使用这些本地 URL。resource 模式需要 `GM_getResourceURL`；使用显式 userscript.grant 数组时需包含该权限。

使用插件转换路径时，构造后立即发送的消息会排队，直到入口准备完成。初始化失败通过 Worker 的 `error` 事件报告；启动后的动态导入加载失败会拒绝 import Promise。缺失模块或资源不会回退到网络加载。使用完毕后调用 `terminate()` 释放 Worker 和桥接。

生产构建暂不支持 `SharedWorker`、`?worker&url` 和嵌套 Worker，会明确报错。资源桥接不会向 Worker 开放通用 GM API。开发仍使用 Vite 模块服务，内部模块注册表仅用于生产。Worker 与 Blob 的创建仍受浏览器 CSP 和脚本管理器限制。

## CSS 与运行时

生产构建默认优先使用 `GM_addStyle`，运行时该 API 不可用时将 `<style>` 插入 `document.head` 或 `document.documentElement`。设置 `cssInject` 会替换默认行为，适用于普通 CSS 导入、CSS Modules 和 `loader: 'css'` 的外部资源。开发时仍由 Vite 处理普通 CSS 导入。

`cssInject` 接收 CSS 文本。请使用箭头函数或 `function` 表达式。方法简写 `cssInject(css) { … }` 会在解析配置时报错。插件将函数源码写入用户脚本，在浏览器中调用，因此函数不能引用配置文件中的局部变量或导入的依赖。以下示例只使用 DOM 注入样式，无需 `GM_addStyle` 权限。

```ts
monkey({
  entry: 'src/main.ts',
  cssInject: (css) => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).append(style);
  },
});
```

如需在构建时传入配置值，可以用 `JSON.stringify` 将值嵌入字符串。字符串必须是可调用的 JavaScript 表达式。

```ts
const layer = 'my-script';
monkey({
  entry: 'src/main.ts',
  cssInject: `css => GM_addStyle(${JSON.stringify('@layer ' + layer + ' {')} + css + '}')`,
});
```

单独处理某个文件时，`?inline` 导出 CSS 文本，`?style` 导出创建函数。每次调用 `createStyle()` 都得到独立的 `HTMLStyleElement`，由调用方插入。两种导入均不受 `cssInject` 控制。开发时工厂创建的元素共享 HMR 更新，原生 `cloneNode()` 副本不跟随更新。

GM API 从 `$` 导入；类型声明、管理器差异和自动导入预设见 [GM API](./gm-api)。开发仅使用普通 Vite 模块服务，不支持 bundled dev。桥接缺失、版本或项目不匹配直接报错，不回退到页面 window。

自动打开开发安装页面使用 Vite 的 `server.open`，例如 `defineConfig({ server: { open: true }, plugins: [monkey({ entry: "src/main.ts" })] })`。

启用 `server.open` 后，Vite 因配置修改而重启时，插件会比较前后两次生成的开发脚本元数据。只有最终的脚本头发生变化时，才会重新打开安装页，仍需在脚本管理器中确认安装。若 `server.open` 是字符串，重新打开的地址沿用该设置。

比较时会额外执行 `userscript.grant` 和 `transformMetadata` 回调。普通源码热更新不会触发比较。生产预览安装页面通过 `preview.open` 自动打开。

开发时，插件在 Vite 编译 CSS 后将本地 `url()` 资源内联为 Data URL，支持 PostCSS、Lightning CSS、CSS Modules、`?inline` 和 `?style`。保留用户的 PostCSS 配置，不设置 `server.origin`，CSS 资源无需向固定开发端口另发请求。资源文件变更参与 HMR；生产资源仍遵循 `assetPublicPath`。
