# 配置

9.x 不保留旧 API 兼容，未知参数直接报错。端口、HMR、target、minify、outDir 等仍使用 Vite 配置。

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';
monkey({
  entry: 'src/main.ts',
  userscript: { name: 'Example', match: ['https://songe.li/*'] },
  dev: { namePrefix: '[dev] ' },
  output: { script: 'example.user.js', meta: true },
  externalGlobals: {
    vue: npmCdn.jsdelivr({
      global: 'Vue',
      path: 'dist/vue.global.prod.js',
    }),
  },
  externalResources: {
    'normalize.css': npmCdn.jsdelivr({ loader: 'css' }),
  },
  css: { inject: 'auto' },
});
```

| 参数              | 含义与默认值                                     |
| ----------------- | ------------------------------------------------ |
| entry             | 必填，相对 Vite root 的入口文件                  |
| userscript        | 元数据对象，grant 可省略、为 none 或权限数组     |
| dev.namePrefix    | 默认 '[dev] '；空字符串禁用前缀                  |
| output.script     | 包名加 .user.js；作用域包名的 / 转为 -           |
| output.meta       | 默认不生成；true 推导 .meta.js，字符串指定文件名 |
| assets            | 省略 publicPath 时内联；设置后使用 @resource     |
| externalGlobals   | 通过 @require 加载的全局库，仅生产生效           |
| externalResources | 通过 @resource 加载的资源，仅生产生效            |
| css.inject        | auto、gm、dom 或 false；默认 auto                |

输出文件名必须位于 outDir 内。注释使用统一内部对齐。公开配置对象具有具名类型，可从 vite-plugin-monkey 导入。

开发入口 URL 保留文件路径中的空格、Unicode 和 `%`。Vite root 外的入口使用 `/@fs/`，仍受 `server.fs.allow` 限制。Vite 的模块加载器目前不支持源码文件名中的 `#`，即使 URL 已编码为 `%23` 也无法加载。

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
        match: ['https://songe.li/*'],
      },
    }),
  ],
}));
```

包信息默认填充仍保留，.user.js 与 .meta.js 共用元数据。普通源码 watch 重建只重置构建收集状态，不重新计算配置；修改配置后由 Vite 重新加载。$extra 可添加自定义字段，但不能设置 grant。

## 权限

唯一入口是 userscript.grant，类型为 'none' | Grant[]。

- 省略：生产自动检测；开发申请全部已支持权限。
- 'none'：开发和生产输出 @grant none；生产检测到需要权限的 API 时构建失败。
- 数组：开发和生产严格使用完整列表，不合并自动检测结果；[] 不输出 @grant。

不再提供顶层 permissions 或 dev.permissions/dev.grant。修改显式权限后需重新安装开发脚本。$extra 不能设置 grant。

## 本地 watch 构建

运行 `pnpm exec vite build --watch` 时，插件自动在完整脚本旁生成本地安装壳，不需要新增配置。例如 `example.user.js` 对应 `example.local.user.js`。安装壳保留当前构建的元数据、权限、`@require` 和 `@resource`，并在最后添加完整产物的绝对文件 URL：

```js
// @require file:///C:/project/dist/example.user.js
```

在 Chrome/Edge 的扩展设置中允许脚本管理器访问文件网址，然后安装 `example.local.user.js`。可以在另一个终端运行 `pnpm exec vite preview`，从列表中选择安装壳，也可以通过管理器导入文件。[Tampermonkey 支持这种本地文件开发方式](https://www.tampermonkey.net/faq.php#Q402)。

修改源码后，watch 更新完整产物；刷新目标网页，让支持本地 `@require` 的管理器读取新代码。该流程不提供 HMR。权限、匹配规则或依赖资源声明变化后，需要重新安装生成的安装壳；移动项目或输出目录后也需要重新安装，因为引用使用绝对路径。

安装壳只在 watch 构建写入文件时生成，与完整脚本使用相同的名称和 namespace。完整脚本和 `.meta.js` 不会增加本地引用，普通 `vite build` 不生成安装壳。文件位置遵循 `output.script`、Vite 的 `build.outDir` 和输出目录覆盖配置。

## 依赖和资源

`externalGlobals` 将导入名称映射到 `GlobalDependency` 对象：`{ global, urls }`。global 是标识符或点分路径，urls 按顺序输出 @require，也可为空并手动配置 userscript.require。URL 为字符串或异步函数，接收 `{ name, version, importName, resolveName }`。

`externalResources` 将导入名称映射到 `ResourceDependency` 对象：`{ loader, url, name? }`。loader 必填，支持 `'css' | 'json' | 'raw' | 'url'`，加载方式完全由它决定，不再通过扩展名或查询后缀推断。需要自定义处理时，用 `raw` 或 `url` 导入资源后，在业务代码中处理。动态导入返回含 default 的模块命名空间，并复用缓存的 Promise。

两者都是顶层字段，各自使用独立类型，无需 `type` 标记。同一导入名称不能同时出现在两组配置中。这些配置仅生产生效，开发使用本地依赖。原来的 `dependencies` 配置和 `Dependency` 联合类型已移除。

`npmCdn.jsdelivr({ global: 'Vue', path: 'dist/vue.global.prod.js' })` 放入 `externalGlobals`，`npmCdn.jsdelivr({ loader: 'css' })` 放入 `externalResources`。helper 返回对应的完整配置，其参数中的 `global` 和 `loader` 必须且只能填写一个；两者都省略或同时填写，类型检查和运行时校验都会报错。`loader` 仅支持上述四种内置名称。`npmCdn` 是对象，通过其 `jsdelivr`、`unpkg`、`jsdelivrFastly`、`cdnjs` 或 `npmmirror` 方法显式选择 CDN。各方法接受相同参数，不再使用 `provider` 字段，也没有默认调用。cdnjs 的 `path` 相对于其库版本目录，可能与 npm 包目录不同，见 [CDN 配置](./cdn-and-minification)。

省略 `path` 时，在构建阶段使用 Vite 的 `createIdResolver`，遵循当前环境的 alias、导出条件和 `mainFields`。显式 `path` 相对于 npm 包根目录，无需列在 `exports` 中或安装到本地。导入子模块时仍使用根包名称和已安装版本；alias 使用目标 npm 包的实际名称和版本，本地应用文件不能映射为 npm CDN URL。详见 [CDN 解析](./cdn-and-minification)。

`assets: { publicPath: 'https://example.com/releases/v1/' }` 将图片、字体、WASM 和 Worker 模块分块输出为 @resource。publicPath 必须是无认证信息、查询和片段的绝对 HTTP(S) 目录 URL。发布脚本前上传资源；资源的 ?inline 和 ?raw 保持显式语义。

resource 模式默认使用 `[name]-[hash][extname]` 将资源平铺到输出目录。只需将 `publicPath` 设置为 GitHub Release 下载目录（例如 `https://github.com/OWNER/REPO/releases/download/v1.0.0/`），然后把脚本与资源分别上传到该 Release。用户设置的 `build.rolldownOptions.output.assetFileNames` 优先，包括字符串和函数；自定义目录时需确保托管地址与输出路径一致。

## 模块产物 {#module-output}

主脚本的 JavaScript 保留 Vite 默认拆分行为。单 chunk 无导出和动态导入，且静态导入全部映射到已配置的全局变量时，直接使用函数包装，真实顶层 await 使用 async 包装；其余模块图使用内部模块注册表。两条路径均不执行二次打包。

主脚本中的同步模块图在当前调用栈启动。共享异步依赖的导入者会等待它完成，无关分支可继续执行。仍有一个已知限制：外部模块导入异步循环中已执行完的成员时，可能在整个循环完成前执行，也可能漏掉循环的失败。主脚本和 Worker 均受影响。运行时处理的是输出 chunk，无法恢复已经被 Vite 合并的模块边界。

生产构建中残留的 `import.meta` 表达式会报错。请使用静态资源导入，或 Vite 能在构建时解析的 `new URL('./asset', import.meta.url)`。`import.meta.env` 遵循 Vite 的构建时替换。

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

显式 `?worker&inline` 在 Vite 产物只有一个 JS 分块、没有剩余模块导入且资源均已内嵌时，保留 Vite 的原生 Module Worker 包装器，不注入注册器或资源桥接。顶层 await 和 `import.meta` 保留原生语义；这条路径不提供额外的启动消息缓冲，异步初始化后才安装消息监听器的代码需自行协调发送时机。

其他 Worker 使用插件的转换路径。源码使用 ESM，可包含静态导入、动态导入和顶层 await；生产构建运行在 Classic Worker 中，每个实例拥有独立的内部模块注册表。启动时读取全部代码块，通过一个局部函数完成注册；注册函数和资源查询函数均不挂载到 Worker 全局。动态导入保留延迟执行和缓存，循环依赖与 live bindings 可跨分块工作。插件接管 Worker 的中间构建格式，`worker.format` 不再决定运行时格式；Vite 的 Worker 插件和输出命名配置仍可使用。

| 资源模式         | Worker 代码                            | Worker 内部图片、字体、WASM            |
| ---------------- | -------------------------------------- | -------------------------------------- |
| `inline`（默认） | 完整模块图内嵌到用户脚本               | 内嵌资源                               |
| `resource`       | 模块分块输出为 `@resource`，启动时读取 | 输出为 `@resource`，入口执行前准备完成 |

`?worker&inline` 始终内嵌 Worker 模块图，其内部资源仍遵循 `assets.publicPath`；要生成包含全部资源的单文件，使用默认的 inline 模式。resource 模式发布时需同时上传全部 Worker 分块和内部资源。Worker 输出命名使用 `worker.rolldownOptions.output`，转换后保留 Vite 的文件名，包括目录、哈希和扩展名；默认资源输出平铺。

父级用户脚本通过 `GM_getResourceURL` 读取资源字节，再经每个 Worker 独立的 `MessageChannel` 传递。Worker 在自己的上下文中创建 Blob URL，无需访问 GM API，也不会直接使用脚本沙箱创建的 Blob URL。静态资源导入、`?url`、`new URL('./asset', import.meta.url)` 和 WASM `?init` 均可使用这些本地 URL。resource 模式需要 `GM_getResourceURL`；使用显式 userscript.grant 数组时需包含该权限。

使用插件转换路径时，构造后立即发送的消息会排队，直到入口准备完成。初始化失败通过 Worker 的 `error` 事件报告；启动后的动态导入加载失败会拒绝 import Promise。缺失模块或资源不会回退到网络加载。使用完毕后调用 `terminate()` 释放 Worker 和桥接。

生产构建暂不支持 `SharedWorker`、`?worker&url` 和嵌套 Worker，会明确报错。资源桥接不会向 Worker 开放通用 GM API。开发仍使用 Vite 模块服务，内部模块注册表仅用于生产。Worker 与 Blob 的创建仍受浏览器 CSP 和脚本管理器限制。

## CSS 与运行时

css.inject 的 auto 优先 GM_addStyle，缺失时用 DOM；gm 强制 GM_addStyle；dom 创建 style；false 关闭自动注入。?style 默认导出创建函数，调用 createStyle() 得到独立 HTMLStyleElement，由调用方插入。开发时工厂创建的元素共享 HMR 更新；原生 cloneNode() 副本不跟随更新。自定义注入使用 ?inline 文本。

GM API 从 `$` 导入；类型声明、管理器差异和自动导入预设见 [GM API](./gm-api)。开发仅使用普通 Vite 模块服务，不支持 bundled dev。桥接缺失、版本或项目不匹配直接报错，不回退到页面 window。

自动打开开发安装页面使用 Vite 的 `server.open`，例如 `defineConfig({ server: { open: true }, plugins: [monkey({ entry: "src/main.ts" })] })`。

生产预览安装页面通过 `preview.open` 自动打开。插件不会在元数据变化后重新打开浏览器；需要更新开发脚本的元数据时，请重新安装。

开发时，插件在 Vite 编译 CSS 后将本地 `url()` 资源内联为 Data URL，支持 PostCSS、Lightning CSS、CSS Modules、`?inline` 和 `?style`。保留用户的 PostCSS 配置，不设置 `server.origin`，CSS 资源无需向固定开发端口另发请求。资源文件变更参与 HMR；生产资源仍遵循 `assets.publicPath`。
