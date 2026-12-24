# 常见问题 {#notes}

## CSP 拦截了 Vite 开发脚本怎么办？ {#csp}

安装并启用 [Disable-CSP](https://github.com/lisonge/Disable-CSP#install)，刷新目标网页。保持 `vite dev` 运行，热更新照常生效。

如果网站通过 `<meta>` 设置 CSP，先打开开发者工具再刷新。调试后关闭扩展。

## Chrome 拦截了本地 Vite 请求怎么办？ {#local-network-access}

在目标网站的 HTTPS 页面打开「网站设置」，允许[本地网络访问](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)，再刷新页面。仅向可信网站授权。

如果 Chrome 单独列出「环回网络」（Loopback network），访问 `localhost` 或 `127.0.0.1` 时允许这一项。

## WASM 模块加载失败怎么办？ {#wasm}

先检查负责加载 WASM 的 JavaScript 胶水代码。Vite 可以识别以下两种静态引用，任选一种即可。

```ts
import wasmUrl from './example.wasm?url';
```

```ts
const wasmUrl = new URL('./example.wasm', import.meta.url).href;
```

插件默认将 WASM 内联到 `.user.js`。如果文件较大，可以通过 [`assetPublicPath`](./configuration#worker) 单独发布。

### 手动指定 WASM 地址 {#wasm-url}

如果胶水代码在运行时拼接路径，例如 `fetch(scriptDirectory + 'example.wasm')`，Vite 可能无法在构建时找到文件。若依赖允许自定义加载地址，可以用 `?url` 导入 WASM 地址，再传给依赖。

以支持 [`locateFile`](https://emscripten.org/docs/api_reference/module.html#Module.locateFile) 的 Emscripten 模块为例，下面的代码只替换 `example.wasm` 的地址，其他文件仍使用默认路径。

```ts
import createModule from './example.js';
import wasmUrl from './example.wasm?url';

const instance = await createModule({
  locateFile(path: string, prefix: string) {
    if (path === 'example.wasm') return wasmUrl;
    return prefix + path;
  },
});
```

### 用 Vite 插件适配胶水代码 {#wasm-glue}

如果构建时报 `Unresolved import.meta`，即使 Vite 已找到 WASM 文件，也要检查胶水代码是否还在其他地方读取 `import.meta.url`。构建后的用户脚本没有稳定的 ES 模块地址，无法靠它推导脚本目录。

例如，[#261](https://github.com/lisonge/vite-plugin-monkey/issues/261) 中的 `logic-solver-plus` 已经用 `new URL('minisat_static.wasm', import.meta.url)` 引用了 WASM。它还会读取模块地址来确定脚本目录，并在 Node.js 分支中使用该地址。仅替换 WASM 加载逻辑仍会报错。

在 `monkey()` 前添加以下插件，在浏览器构建时禁用 Node.js 分支，移除对脚本地址的直接读取，保留 WASM 的静态引用。

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  plugins: [
    {
      name: 'logic-solver-web',
      enforce: 'pre',
      apply: 'build',
      transform(code, id) {
        if (!/\/logic-solver-plus\/(?:mjs\/)?minisat_static$/.test(id)) return;

        return code
          .replace(
            /var ENVIRONMENT_IS_NODE = [^\n]+;/,
            'const ENVIRONMENT_IS_NODE = false;',
          )
          .replace(
            /var (_scriptName|_scriptDir) = import\.meta\.url;/,
            "var $1 = '';",
          );
      },
    },
    monkey({ entry: 'src/main.ts' }),
  ],
});
```

该示例已在 `logic-solver-plus` 0.2.2 和 0.3.1 上验证。正则表达式匹配的是这两个版本生成的代码。升级依赖或适配其他模块时，请先检查对应的胶水代码。

## 混用 IIFE 和 UMD 时，为什么 Element Plus 找不到 Vue？ {#mixed-iife-and-umd-at-require}

在 [`externalGlobals`](./configuration#cdn) 中，给 Vue 设置 `after`，在 Vue 加载后、Element Plus 加载前执行 `globalThis.Vue = Vue`。

Vue 的 IIFE 文件声明的 `var Vue` 可能只在用户脚本内可见。Element Plus 的 UMD 文件读取 `globalThis.Vue`，找不到时会报 `Cannot read properties of undefined (reading 'defineComponent')`。

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: npmCdn.jsdelivr({
      name: 'Vue',
      path: 'dist/vue.global.prod.js',
      after: 'globalThis.Vue = Vue;',
    }),
    'element-plus': npmCdn.jsdelivr({
      name: 'ElementPlus',
      path: 'dist/index.full.min.js',
    }),
  },
});
```

如果 `.user.js` 中缺少 Vue 的 `@require`，检查源码是否导入了 `vue`。

如果 UMD 文件读取的是 `window.Vue`，设置 `after: 'window.Vue = Vue;'`。参见 [#5](https://github.com/lisonge/vite-plugin-monkey/issues/5)。

手动配置 `url` 数组时，也可以用 `scriptDataUrl(fn, ...args)` 传入 JSON 值或顶层 `undefined`。函数不能引用配置文件的局部变量。

## `monkey()` 放在哪个位置？ {#work-with-other-plugins}

放在修改输出代码的插件之后，让它们先处理 Vite 生成的 JS 分块。

## 如何用 @vitejs/plugin-legacy 添加 polyfill？ {#polyfill}

设置 `renderLegacyChunks: false` 和 `modernPolyfills: true`，让 polyfill 在用户脚本入口前执行。

```sh
pnpm add -D @vitejs/plugin-legacy
```

```ts
// vite.config.ts
import legacy from '@vitejs/plugin-legacy';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  plugins: [
    legacy({ renderLegacyChunks: false, modernPolyfills: true }),
    monkey({ entry: 'src/main.ts' }),
  ],
});
```
