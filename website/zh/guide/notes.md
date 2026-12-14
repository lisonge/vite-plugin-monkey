# 常见问题 {#notes}

## CSP 拦截了 Vite 开发脚本怎么办？ {#csp}

安装并启用 [Disable-CSP](https://github.com/lisonge/Disable-CSP#install)，刷新目标网页。保持 `vite dev` 运行，热更新照常生效。

如果网站通过 `<meta>` 设置 CSP，先打开开发者工具再刷新。调试后关闭扩展。

## Chrome 拦截了本地 Vite 请求怎么办？ {#local-network-access}

在目标网站的 HTTPS 页面打开「网站设置」，允许[本地网络访问](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)，再刷新页面。仅向可信网站授权。

如果 Chrome 单独列出「环回网络」（Loopback network），访问 `localhost` 或 `127.0.0.1` 时允许这一项。

## 混用 IIFE 和 UMD 时，为什么 Element Plus 找不到 Vue？ {#mixed-iife-and-umd-at-require}

在 [`externalGlobals`](./configuration#cdn) 中，用 `scriptDataUrl` 在 Vue 加载后、Element Plus 加载前执行 `globalThis.Vue = Vue`。

Vue 的 IIFE 文件声明的 `var Vue` 可能只在用户脚本内可见。Element Plus 的 UMD 文件读取 `globalThis.Vue`，找不到时会报 `Cannot read properties of undefined (reading 'defineComponent')`。

```ts
// vite.config.ts
import monkey, { npmCdn, scriptDataUrl } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: [
        npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
        scriptDataUrl(';globalThis.Vue = Vue;'),
      ],
    },
    'element-plus': {
      global: 'ElementPlus',
      url: npmCdn.jsdelivr({ path: 'dist/index.full.min.js' }),
    },
  },
});
```

如果 `.user.js` 中缺少 Vue 的 `@require`，检查源码是否导入了 `vue`。

如果 UMD 文件读取的是 `window.Vue`，改用 `scriptDataUrl(';window.Vue = Vue;')`。参见 [#5](https://github.com/lisonge/vite-plugin-monkey/issues/5)。

`scriptDataUrl(fn, ...args)` 的参数支持 JSON 值和顶层 `undefined`。函数不能引用配置文件的局部变量。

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
