# 配置参考 {#configuration}

所有选项都直接传给 `monkey()`，只有 `entry` 必填。插件默认将代码和资源打包成一个 `.user.js` 文件。

| 用途           | 生效阶段                | 选项                                                                                                          |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| 入口与脚本信息 | 开发、构建              | [`entry`](#options)、[`userscript`](#userscript)、[`transformMetadata`](#transform-metadata)                  |
| 模块转换       | 开发、构建              | [`autoImportGmApi`](#auto-import)、[`nativeGlobals`](#runtime)                                                |
| 脚本名称前缀   | 仅开发                  | [`devNamePrefix`](#options)                                                                                   |
| 主脚本         | 构建、预览              | [`scriptFile`](#watch)                                                                                        |
| 元数据文件     | 构建                    | [`metaFile`](#watch)                                                                                          |
| 本地安装脚本   | 仅写入磁盘的 Watch 构建 | [`localFile`](#watch)                                                                                         |
| 资源与样式     | 构建                    | [`assetPublicPath`](#worker)、[`cssInject`](#css-inject)                                                      |
| 外部依赖       | 构建                    | [`externalGlobals`](#cdn)、[`externalImports`](#external-imports)、[`externalResources`](#external-resources) |

## 入口与脚本信息 {#options}

```ts
// vite.config.ts
import monkey from 'vite-plugin-monkey';

monkey({ entry: 'src/main.ts' });
```

| 选项            | 默认值     | 用法                                                       |
| --------------- | ---------- | ---------------------------------------------------------- |
| `entry`         | 必填       | 相对于 Vite 根目录的入口路径                               |
| `devNamePrefix` | `'[dev] '` | 同时安装开发版和发布版时，用前缀区分脚本。设为 `''` 可移除 |

### userscript {#userscript}

用 `userscript.match` 限定脚本运行的页面。名称、版本和描述默认取自 `package.json`，可在 `userscript` 中覆盖。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  userscript: {
    name: 'Reading list',
    match: ['https://example.org/articles/*'],
  },
});
```

`match` 每项生成一行 `@match`。修改匹配规则后需重新安装脚本。自定义字段写入 `$extra`。

为避免自动更新时正式版覆盖开发中的脚本，插件会为开发安装脚本（`serve`）和 Watch 本地安装脚本（`local`）写入 `@downloadURL none` 和 `@updateURL none`，覆盖 `userscript` 和 `$extra` 中的同名字段。可通过 [`transformMetadata`](#transform-metadata) 修改这两个默认值。主脚本（`build`）和元数据文件（`meta`）保留配置的更新地址。

## GM API 与权限 {#gm-api}

从 `$` 导入 GM API，构建时自动生成 `@grant`。下面的脚本记录访问次数，刷新后继续累加。

```ts
// src/main.ts
import { GM_getValue, GM_setValue } from '$';

const visits = GM_getValue('visits', 0) + 1;
GM_setValue('visits', visits);
console.log(visits);
```

```jsonc
// tsconfig.json
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-monkey/client"],
  },
}
```

构建时自动生成 `@grant GM_getValue` 和 `@grant GM_setValue`。

构建依赖 GM API 的库时，在 `build.rolldownOptions.external` 中加入 `$`，交给使用该库的项目解析。

### userscript.grant {#grants}

| `grant`           | 生成的权限                                                 |
| ----------------- | ---------------------------------------------------------- |
| 省略              | 开发时申请全部权限，构建时按 GM API 引用和资源加载需求生成 |
| `['GM_getValue']` | 只写入指定权限                                             |
| `[]`              | 不写 `@grant`                                              |
| `'none'`          | 写入 `@grant none`                                         |
| `(grants) => …`   | 接收自动检测的权限，返回权限数组或 `'none'`                |

`grant` 回调在 Node.js 中同步执行。开发服务器每次生成安装脚本头时，都会传入全部受支持的权限。每轮构建（含 Watch 重建）只调用一次回调，传入自动推断的权限，所有输出文件共用这次的结果。

显式配置或回调返回的权限未包含脚本或自定义 `cssInject` 引用的 API 时，构建会发出警告，保留你指定的权限。默认样式注入器在 `GM_addStyle` 不可用时会改用 DOM，因此可以省略该权限。若插件生成的资源加载代码缺少必需的权限，构建会报错。

通过 `userWindow[key]` 动态调用 `GM_notification` 时，用回调补上通知权限，保留自动检测的权限。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  userscript: { grant: (grants) => [...grants, 'GM_notification'] },
});
```

### autoImportGmApi {#auto-import}

已有脚本直接调用 `GM_getValue()` 时，开启 `autoImportGmApi` 即可沿用原写法。它默认关闭，支持 `GM`、`GM_*`、`userWindow` 和 `unsafeWindow`。

```ts
// vite.config.ts
monkey({ entry: 'src/main.ts', autoImportGmApi: true });
```

TypeScript 项目还需将 `compilerOptions.types` 中的 `vite-plugin-monkey/client` 换成 `vite-plugin-monkey/global`。

项目已用 `unplugin-auto-import` 时，保持 `autoImportGmApi` 关闭，加入 `gmAutoImportPreset()`。

```ts
// vite.config.ts
import AutoImport from 'unplugin-auto-import/vite';
import { gmAutoImportPreset } from 'vite-plugin-monkey';

AutoImport({ imports: [gmAutoImportPreset()] });
```

## 样式注入 {#style}

### cssInject {#css-inject}

关闭面板时需要移除样式，可以用 `cssInject` 给 `<style>` 指定 ID。默认优先调用 `GM_addStyle`，不可用时插入 `<style>`。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  cssInject(css) {
    const style = document.createElement('style');
    style.id = 'reading-panel-style';
    style.textContent = css;
    (document.head || document.documentElement).append(style);
  },
});
```

除了上面的对象方法简写，`cssInject` 还接受箭头函数、函数表达式或表示可调用 JavaScript 表达式的字符串（如 `'window.injectStyle'`）。函数和方法可以使用 `async`。直接传入生成器函数、`.bind()` 返回的函数或依赖 `super` 的方法会导致构建失败。

插件在构建时将函数源码写入用户脚本。浏览器在注入样式时调用该函数并传入 CSS 文本。函数无法访问配置文件的局部变量，也无法通过 `this` 访问配置对象，请将所需常量写在函数内部。插件忽略返回值，也不会等待 Promise 完成。

### Shadow DOM {#shadow-dom}

页面样式无法匹配 Shadow DOM 内的元素。用 `?style` 将样式直接插入 Shadow Root。

```ts
// src/main.ts
import createStyle from './panel.css?style';

const host = document.createElement('div');
document.body.append(host);
const shadow = host.attachShadow({ mode: 'open' });
shadow.append(createStyle());
```

`?style` 每次调用都创建一个支持热更新的 `<style>` 元素。将 `vite-plugin-monkey/style` 加入 `compilerOptions.types`。只需要 CSS 字符串时用 `?inline`。

## 外部依赖与 CDN {#dependencies}

要减小脚本体积，可让发布的脚本从 CDN 加载大型依赖。源码中的 `import` 保持不变，开发时仍用本地依赖。

| CDN 提供的文件                              | 配置                                       | 加载方式                             |
| ------------------------------------------- | ------------------------------------------ | ------------------------------------ |
| 暴露全局变量的脚本，如 `vue.global.prod.js` | [`externalGlobals`](#cdn)                  | `@require`                           |
| 浏览器可直接导入的 ES 模块                  | [`externalImports`](#external-imports)     | 原生 `import`，可选 `@resource` 缓存 |
| 样式表、JSON、文本或二进制资源              | [`externalResources`](#external-resources) | `@resource`                          |

同一个导入名可以同时配置在 `externalGlobals` 和 `externalImports` 中。构建时，主脚本优先使用 `externalGlobals`，Worker 使用 `externalImports`。这条规则同时适用于静态导入和动态导入。`externalResources` 的导入名不能与这两项重复。

`npmCdn.jsdelivr()` 等方法直接返回完整的依赖配置。将返回值赋给导入名即可，无需再包一层 `{ url: … }`。用 `path` 指定包内文件，省略时使用 Vite 解析的包入口。

- `externalGlobals` 用 `name` 指定全局变量名，例如 `npmCdn.jsdelivr({ name: 'Vue', path: 'dist/vue.global.prod.js' })`。
- `externalImports` 可用 `npmCdn.unpkg({ resource: 'auto' })` 让插件自动判断是否缓存模块。
- `externalResources` 可用 `name` 和 `loader` 指定资源名和加载方式，例如 `npmCdn.jsdelivr({ name: 'theme', loader: 'css' })`。

手动配置时，`url` 接受字符串或 `CdnLink` 对象。`externalGlobals` 的 `url` 还支持数组，可用 `npmCdn.jsdelivr({ path }).url` 取出单个链接。

自定义 CDN 时，将下面的 `vueLink` 用在 `{ url: vueLink }` 中。构建期间需要解析依赖 URL 时，插件在 Node.js 中调用 `CdnLink.resolve`。它接收 `{ name, version, importName, resolveName }`，返回字符串或 `Promise<string>`。`resolveName` 是指定的 `path` 或 Vite 解析的包内路径。

```ts
import type { CdnLink } from 'vite-plugin-monkey';

const vueLink: CdnLink = {
  path: 'dist/vue.esm-browser.prod.js',
  resolve: ({ name, version, resolveName }) =>
    `https://cdn.example.com/${name}@${version}/${resolveName}`,
};
```

`local` 仅影响 `resource: 'auto'` 时的模块检测，默认为 `true`。如果 CDN 文件与本地 npm 包内的文件路径或内容不同，请设置 `local: false`。内置方法中只有 `npmCdn.cdnjs()` 设置了此选项。手动解析地址时使用 `npmCdn.jsdelivr().url.resolve(context)`。

### externalGlobals {#cdn}

用 `@require` 加载 Vue 后，`import { version } from 'vue'` 读取的是 `Vue.version`。`url` 数组按顺序加载。

`name` 支持全局变量名（如 `Vue`）和点分路径（如 `window.Vue`），不支持其他 JavaScript 表达式。

在 `externalGlobals` 中，`npmCdn` 的 `before` 和 `after` 接受 JavaScript 源码字符串。插件将它们转换为 Data URL，按 `before`、CDN 脚本、`after` 的顺序生成 `@require`。可以只写其中一项。未使用该依赖时，两段脚本也会省略。见 [Vue 和 Element Plus 混合加载示例](./notes#mixed-iife-and-umd-at-require)。

```sh
pnpm add vue
```

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: npmCdn.jsdelivr({ name: 'Vue', path: 'dist/vue.global.prod.js' }),
  },
});
```

```ts
// src/main.ts
import { version } from 'vue';

console.log(version);
```

Element Plus 找不到 Vue 时，参见 [IIFE 和 UMD 混用](./notes#mixed-iife-and-umd-at-require)。

### externalImports {#external-imports}

主脚本和每个 Worker 各自将本地 JavaScript 打包成一个文件。即使某个本地模块通过 `import()` 延迟执行，其中静态导入的外部模块仍可能在启动时加载。要推迟请求，请直接对外部模块使用 `import()`。

如果主脚本需要按需加载 Vue，请移除 `externalGlobals.vue`，使用下面的配置并在使用处调用 `import('vue')`。如果保留上面的 `externalGlobals.vue`，主脚本和 Worker 都可以写 `import { version } from 'vue'`，只有 Worker 会加载下面的 ESM 文件。

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalImports: {
    vue: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }),
  },
});
```

`resource` 决定是否通过 `@resource` 缓存模块。

- `false`（默认值）让主脚本和 Worker 通过原生 `import` 加载原始 URL。插件跳过模块检测，也不会为这些导入申请 GM 权限。
- `'auto'` 在构建时检查模块源码，可能会请求 CDN。只要包含静态导入、动态导入（包括 `import(variable)`）、从其他模块再导出或 `import.meta`，就保留原始 URL。其余模块在权限允许时使用缓存。
- `true` 跳过检测，强制缓存。适用于已确认可以从 Blob URL 独立运行的模块。

缓存需要 `GM_getResourceText`。省略 `userscript.grant` 时，插件会按需添加该权限。在自动模式下，设置 `grant: 'none'` 或指定的权限数组不包含该权限时，插件会跳过检测，直接导入原始 URL。权限回调会收到包含候选缓存权限的列表，如果回调移除了该权限，自动模式也会回退到原始 URL。显式设置 `resource: true` 或其他资源仍需该权限时，缺少权限会导致构建失败。

自动检测只检查构建后保留的导入，主脚本和 Worker 共享同一 URL 的检测结果。对于 `local: true` 的 CDN 链接，插件优先读取已安装的 npm 包内的对应文件，文件不存在时才请求 CDN。固定 URL 和 `local: false` 的链接直接通过 `fetch` 检测。读取、请求或解析失败时，插件会发出警告并保留原始 URL。检测不改变 `@resource` 使用的 CDN 地址。

### externalResources {#external-resources}

资源已有可用的 URL 时，用 `externalResources` 将导入名映射到该地址。插件按导入名精确匹配（包括 `?url` 等后缀），生成 `@resource`。你无需随脚本再发布一份该文件。如果要发布 Vite 构建生成的资源，见 [`assetPublicPath`](#worker)。

`name` 可指定资源名，`loader` 可选 `css`、`json`、`raw` 或 `url`。省略 `loader` 时，插件按以下顺序推断。

1. 导入名带有 `?raw` 或 `?url` 时，分别使用 `raw` 或 `url`。
2. 文件后缀为 `.css` 或 `.json` 时，分别使用 `css` 或 `json`。如果导入外部 CSS 时带有 `?inline`，插件会使用 `raw` 返回资源文本，不会编译或注入样式。
3. Vite 识别的静态资源（如 `.svg`、`.woff2`、`.txt`）以及通过 [`assetsInclude`](https://cn.vite.dev/config/shared-options.html#assetsinclude) 添加的资源使用 `url`。如需读取文本内容，可用 `?raw`。

插件优先检查资源 URL 的文件名。URL 没有后缀时，插件会检查解析出的包内文件名，使用固定 URL 时则检查导入名。如果仍无法推断，请显式指定 `loader`。

下面的示例会自动识别 `.css`，从 CDN 加载 Element Plus 样式表并注入页面。

```sh
pnpm add element-plus
```

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalResources: {
    'element-plus/dist/index.css': npmCdn.unpkg(),
  },
});
```

```ts
// src/main.ts
import 'element-plus/dist/index.css';
```

## 构建与发布 {#output}

### scriptFile、metaFile 与 localFile {#watch}

用 `scriptFile` 固定下载文件名。将 `@updateURL` 指向 `metaFile` 生成的 `.meta.js`，检查更新时只需下载脚本头。

```ts
// vite.config.ts
monkey({ entry: 'src/main.ts', scriptFile: 'example.user.js', metaFile: true });
```

`scriptFile` 默认为 `<包名>.user.js`。三个文件的路径都相对于 `build.outDir`，且不能重名。

`metaFile` 和 `localFile` 共用导出类型 `AuxiliaryFile`。设为 `false` 时跳过该文件，设为 `true` 时根据 `scriptFile` 自动命名。也可以直接指定文件名，或传入同步函数 `(scriptFile: string) => string`，返回非空文件名。

| 选项        | 默认值  | 设为 `true` 时的输出    |
| ----------- | ------- | ----------------------- |
| `metaFile`  | `false` | `example.meta.js`       |
| `localFile` | `true`  | `example.local.user.js` |

自动命名时，插件保留原目录，将 `scriptFile` 末尾的 `.user.js` 或 `.js` 替换为对应后缀。没有这些后缀时直接追加。

`metaFile` 和 `localFile` 回调在 Vite 解析构建配置时由 Node.js 执行。只有写入磁盘的 Watch 构建才会计算 `localFile`。Watch 重建时沿用已计算的文件名。开发和预览服务器都不会调用这两个回调。

`vite preview` 会在 `build.outDir` 及子目录中查找 `*.user.js` 文件。如果配置的 `scriptFile` 已存在，预览也会包含它，即使文件名是 `scripts/example.js`。部分脚本管理器依赖 `.user.js` 后缀识别安装链接，建议发布时保留该后缀。

如果问题只在构建后出现，`--watch` 可以在保存时自动重新构建。

```sh
pnpm exec vite build --watch
```

安装一次 `dist/example.local.user.js` 并允许读取本地文件。这个本地安装脚本通过 `@require` 加载 `example.user.js`，每次构建后刷新目标网页即可。发布时使用 `example.user.js`。

可以用回调将本地安装脚本放到单独的目录中。

```ts
// vite.config.ts
import monkey, { type AuxiliaryFile } from 'vite-plugin-monkey';

const localFile: AuxiliaryFile = (scriptFile) => `install/${scriptFile}`;

monkey({
  entry: 'src/main.ts',
  scriptFile: 'example.user.js',
  localFile,
});
```

### JavaScript 压缩 {#minify}

在 Vite 中配置 `build.minify`。省略该选项或设为 `false` 时，插件使用 Oxc 格式化主脚本和 Worker 的 JavaScript 代码并移除注释，保留变量名，不做压缩。用户脚本头部的元数据会单独生成。

设为 `true` 或 `'oxc'` 时，Vite 使用 Oxc 压缩主脚本和 Worker 的代码块。

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  plugins: [monkey({ entry: 'src/main.ts' })],
  build: { minify: 'oxc' },
});
```

也可以选择 Vite 支持的其他压缩器，如 `'terser'` 或 `'esbuild'`。开启压缩后，插件会直接组装 Vite 输出的代码，不再格式化或二次压缩。因此，插件随后添加的包装函数、CSS 注入和 Worker 启动代码可能保留空白和原始变量名。

如果配置了 `build.minify: 'terser'`，请在项目中安装 `terser`。Vite 会在压缩代码块时应用 `build.terserOptions`。

CSS 压缩由 `build.cssMinify` 单独控制，默认为 `true`。

### assetPublicPath {#worker}

图片、字体、WASM 和 Worker 默认内联到 `.user.js`。如果项目包含较大的 WASM、Worker 或多份字体，可以将 `assetPublicPath` 设为发布资源的绝对 HTTP(S) 目录地址。插件会把这些资源单独输出到 `dist`，用目录地址和构建后的文件名自动生成 `@resource`，减小 `.user.js` 体积。

如果编译器生成的 JavaScript 胶水代码无法加载 WASM，或构建时报 `Unresolved import.meta`，参见 [WASM 模块加载失败怎么办？](./notes#wasm)。

可以同时使用 `externalResources` 和 `assetPublicPath`，例如从 CDN 加载样式表，同时随脚本发布本地字体和 Worker。

| 使用场景                                                                                             | 配置                                                                |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 为 `import font from './font.woff2?url'` 指定已有的字体地址                                          | [`externalResources`](#external-resources)，键为 `./font.woff2?url` |
| 随脚本发布本地 CSS 中 `url('./font.woff2')` 或 `new URL('./font.woff2', import.meta.url)` 引用的字体 | `assetPublicPath`                                                   |
| 随脚本发布 Worker 及其引用的静态资源                                                                 | `assetPublicPath`                                                   |

主线程通过 `import('./lazy.ts')` 动态导入的本地 JS 仍打包在 `.user.js` 中。`?inline` 和 `?raw` 保留原有行为，`?worker&inline` 只强制内联 Worker 代码，Worker 引用的资源仍可单独输出。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  assetPublicPath: 'https://github.com/owner/repo/releases/download/v1.0.0/',
});
```

使用上面的配置时，将 `dist` 中的脚本和资源按原文件名上传到标签为 `v1.0.0` 的 GitHub Release。若显式配置 [`userscript.grant`](#grants)，需包含 `GM_getResourceURL` 才能读取这些资源。

所有 Worker 均以原生 Module Worker 运行。创建 Worker 时，主线程通过 `GM_getResourceText` 读取单独发布的入口和缓存的外部模块，通过 `GM_getResourceURL` 读取单独发布的静态资源。如果手动配置了 `userscript.grant`，请按需添加对应权限。

同一页面内，脚本会缓存 Worker 入口和依赖的 Blob URL，各个 Worker 实例的模块状态相互独立。创建 Worker 入口 Blob 前，主线程会将入口源码中静态资源和缓存模块的占位符替换为对应的 Blob URL。缓存模块支持静态导入、再导出和动态导入。

如果占位符与某个 Worker 中的字符串冲突，插件会给本次构建自动生成的所有资源名加上相同的后缀（例如 `:0`）。`@resource` 声明和 GM 调用使用相同的名称。资源发布地址以及通过 `userscript.resource` 或 `externalResources.name` 指定的名称保持不变。

对于 `externalImports` 中通过 `@resource` 缓存的模块，即使只通过 `import()` 动态导入，也会在创建 Worker 时读取 GM 缓存。资源缺失可能导致 `new Worker()` 同步抛错。仅动态导入的模块仍在首次导入时执行。

插件使用 `GM_getResourceURL(name, false)` 读取静态资源。对于 Data URL，插件按构建时推断的文件类型修正 MIME。对于 Blob URL，插件直接复用原地址。如果脚本管理器返回的 Blob 类型不是 `application/wasm`，WASM 流式加载会失败。

原生 Worker 在顶层 `await` 期间就可能收到消息。如果 Worker 在异步初始化后才注册消息监听器，请等它发出就绪信号后再发送第一条请求。

Worker 单独发布后仍用 `?worker` 导入。

```ts
// src/main.ts
import TaskWorker from './worker.ts?worker';

const worker = new TaskWorker();
worker.onmessage = ({ data }) => console.log(data);
worker.postMessage(21);
```

```ts
// src/worker.ts
self.onmessage = ({ data }) => self.postMessage(data * 2);
```

### transformMetadata {#transform-metadata}

`.meta.js` 和 `.user.js` 默认共用脚本头。资源较多时，用 `transformMetadata` 从 `.meta.js` 中移除 `@resource`，减少检查更新时的下载量。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  metaFile: true,
  transformMetadata({ target, entries }) {
    if (target === 'meta') return entries.filter(([key]) => key !== 'resource');
    return entries;
  },
});
```

插件收集完依赖和权限后，在 Node.js 中为每份脚本头单独调用 `transformMetadata`，支持异步函数。`target` 标明当前输出的是开发安装脚本（`serve`）、主脚本（`build`）、独立元数据文件（`meta`）还是 Watch 本地安装脚本（`local`）。返回 `[key, ...values][]` 时由插件排版，键名省略 `@`。也可以返回包含起止标记的完整脚本头。

## 原生全局对象 {#runtime}

一些网站使用了不符合规范的 polyfill，覆盖了浏览器原生的 `Map`、`Set` 等全局对象，导致依赖这些对象的用户脚本运行异常。

用 `nativeGlobals` 指定要替换的全局标识符。下面的配置让 `new Map()` 使用独立 iframe 提供的原生 `Map`。显式访问的 `window.Map` 和局部声明的同名变量不受影响。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: { names: ['Map'] },
});
```

| 选项                   | 默认值     | 用法                                                                                        |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------- |
| `nativeGlobals.names`  | 必填       | 指定要替换的全局标识符。省略 `nativeGlobals` 或设为 `names: []` 时禁用替换                  |
| `nativeGlobals.source` | `'iframe'` | 默认从 iframe 获取。设为 `'polyfill'` 时优先使用 `core-js-pure`，未覆盖的对象从 iframe 获取 |
