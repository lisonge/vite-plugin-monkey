# 配置参考 {#configuration}

`monkey()` 只要求指定入口。默认将代码和资源打包成一个 `.user.js` 文件。

## 入口与脚本信息 {#options}

```ts
// vite.config.ts
import monkey from 'vite-plugin-monkey';

monkey({ entry: 'src/main.ts' });
```

| 选项 | 默认值 | 用法 |
| --- | --- | --- |
| `entry` | 必填 | 相对于 Vite 根目录的入口路径 |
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
    "types": ["vite/client", "vite-plugin-monkey/client"]
  }
}
```

构建时自动生成 `@grant GM_getValue` 和 `@grant GM_setValue`。

构建依赖 GM API 的库时，在 `build.rolldownOptions.external` 中加入 `$`，交给使用该库的项目解析。

### userscript.grant {#grants}

| `grant` | 生成的权限 |
| --- | --- |
| 省略 | 开发时申请全部权限，构建时按 GM API 引用和资源加载需求生成 |
| `['GM_getValue']` | 只写入指定权限 |
| `[]` | 不写 `@grant` |
| `'none'` | 写入 `@grant none`，代码需要权限时构建报错 |
| `(grants) => …` | 接收自动检测的权限，返回权限数组或 `'none'` |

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
  cssInject: (css) => {
    const style = document.createElement('style');
    style.id = 'reading-panel-style';
    style.textContent = css;
    (document.head || document.documentElement).append(style);
  },
});
```

`cssInject` 接受函数或函数表达式字符串，不能引用配置文件的局部变量。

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

| CDN 提供的文件 | 配置 | 加载方式 |
| --- | --- | --- |
| 暴露全局变量的脚本，如 `vue.global.prod.js` | [`externalGlobals`](#cdn) | `@require` |
| 浏览器可直接导入的 ES 模块 | [`externalImports`](#external-imports) | 原生 `import`，可选 `@resource` 缓存 |
| 样式表、JSON、文本或二进制资源 | [`externalResources`](#external-resources) | `@resource` |

同一个导入名只能选一种方式。`url` 可以直接写地址，用 `npmCdn` 按本地安装的版本生成，或传入自定义函数 `({ name, version, importName, resolveName }) => string | Promise<string>`。

### externalGlobals {#cdn}

用 `@require` 加载 Vue 后，`import { version } from 'vue'` 读取的是 `Vue.version`。`url` 数组按顺序加载。

`name` 支持全局变量名（如 `Vue`）和点分路径（如 `window.Vue`），不支持其他 JavaScript 表达式。

```sh
pnpm add vue
```

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: {
      name: 'Vue',
      url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
    },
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

按需加载 Vue 时，用 `externalImports` 替换 `externalGlobals.vue`，在使用处调用 `import('vue')`。单文件 ESM 可设 `resource: true` 通过 `@resource` 缓存。

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalImports: {
    vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) },
  },
});
```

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
    'element-plus/dist/index.css': { url: npmCdn.unpkg() },
  },
});
```

```ts
// src/main.ts
import 'element-plus/dist/index.css';
```

## 构建与发布 {#output}

### scriptFile 与 metaFile {#watch}

用 `scriptFile` 固定下载文件名。将 `@updateURL` 指向 `metaFile` 生成的 `.meta.js`，检查更新时只需下载脚本头。

```ts
// vite.config.ts
monkey({ entry: 'src/main.ts', scriptFile: 'example.user.js', metaFile: true });
```

`scriptFile` 相对于 `build.outDir`，默认为 `<包名>.user.js`。`metaFile` 默认关闭，也可传文件名或同步函数 `(scriptFile) => string`。

如果问题只在构建后出现，`--watch` 可以在保存时自动重新构建。

```sh
pnpm exec vite build --watch
```

安装一次 `dist/example.local.user.js` 并允许读取本地文件。它通过 `@require` 加载本地的 `example.user.js`，每次构建后刷新目标网页即可。发布时使用 `example.user.js`。

### assetPublicPath {#worker}

图片、字体、WASM 和 Worker 默认内联到 `.user.js`。如果项目包含较大的 WASM、Worker 或多份字体，可以将 `assetPublicPath` 设为发布资源的绝对 HTTP(S) 目录地址。插件会把这些资源单独输出到 `dist`，用目录地址和构建后的文件名自动生成 `@resource`，减小 `.user.js` 体积。

可以同时使用 `externalResources` 和 `assetPublicPath`，例如从 CDN 加载样式表，同时随脚本发布本地字体和 Worker。

| 使用场景 | 配置 |
| --- | --- |
| 为 `import font from './font.woff2?url'` 指定已有的字体地址 | [`externalResources`](#external-resources)，键为 `./font.woff2?url` |
| 随脚本发布本地 CSS 中 `url('./font.woff2')` 或 `new URL('./font.woff2', import.meta.url)` 引用的字体 | `assetPublicPath` |
| 随脚本发布 Worker、它的 JS 分块及引用的静态资源 | `assetPublicPath` |

主线程通过 `import('./lazy.ts')` 动态导入的本地 JS 仍打包在 `.user.js` 中。`?inline` 和 `?raw` 保留原有行为，`?worker&inline` 只强制内联 Worker 代码，Worker 引用的资源仍可单独输出。

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  assetPublicPath: 'https://github.com/owner/repo/releases/download/v1.0.0/',
});
```

使用上面的配置时，将 `dist` 中的脚本和资源按原文件名上传到标签为 `v1.0.0` 的 GitHub Release。若显式配置 [`userscript.grant`](#grants)，需包含 `GM_getResourceURL` 才能读取这些资源。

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

`target` 为 `serve`、`build`、`meta` 或 `local`。返回 `[key, ...values][]` 由插件排版，键名省略 `@`。也可以返回包含起止标记的完整脚本头。支持异步函数。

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

| 选项 | 默认值 | 用法 |
| --- | --- | --- |
| `nativeGlobals.names` | 必填 | 指定要替换的全局标识符。省略 `nativeGlobals` 或设为 `names: []` 时禁用替换 |
| `nativeGlobals.source` | `'iframe'` | 默认从 iframe 获取。设为 `'polyfill'` 时优先使用 `core-js-pure`，未覆盖的对象从 iframe 获取 |
