# 从 8.x 迁移到 9.x

移除 `monkey()` 内的 `server` 和 `build` 分组。Vite 自身的选项仍写在 `defineConfig` 中。

## 参数对照 {#options}

| 8.x | 9.x |
| --- | --- |
| `server.open` | 移到 Vite 的 `server.open` |
| `server.prefix` | `devNamePrefix`，用 `''` 禁用 |
| `server.mountGmApi` | 删除。自动导入用 [`autoImportGmApi`](./configuration#auto-import) |
| `build.autoGrant` | 省略 [`userscript.grant`](./configuration#grants) 自动检测，用回调追加权限或用数组指定全部权限 |
| `build.fileName` | `scriptFile`，只接受字符串 |
| `build.metaFileName` | `metaFile` |
| `build.assetsBaseUrl` | `assetPublicPath` |
| `build.externalGlobals` | `externalGlobals`，值为 `{ name, url }` |
| `build.externalResource` | `externalResources`，值为 `{ url, loader?, name? }` |
| `build.cssSideEffects` | `cssInject` |
| `generate`、`align`、`format.align` | [`transformMetadata({ target, entries })`](./configuration#transform-metadata) |
| `styleImport` | 删除。`?style` 现在返回工厂函数，改用 [`createStyle()`](./configuration#shadow-dom) |
| `clientAlias` | 删除。从 [`$`](./configuration#gm-api) 导入 GM API |

删除 bundled dev 配置。将自定义资源 loader 的处理逻辑移到脚本中。

可保留 Vite 的 [`build.minify`](./configuration#minify) 配置。现在由 Vite 统一压缩主脚本和 Worker 的代码块，插件不再二次压缩。使用 Terser 的项目请保留 `terser` 依赖。`build.terserOptions` 仅作用于 Vite 输出的代码块，插件随后添加的包装代码不会经过 Terser 处理。

如果之前用数组配置 [`nativeGlobals`](./configuration#runtime)，请将数组移到 `nativeGlobals.names`，并将顶层的 `nativeGlobalsSource` 移到 `nativeGlobals.source`。使用默认的 `'iframe'` 时可省略 `source`。

```diff
- nativeGlobals: ['Map', 'Set'],
- nativeGlobalsSource: 'polyfill',
+ nativeGlobals: { names: ['Map', 'Set'], source: 'polyfill' },
```

## 迁移后的配置 {#configuration}

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey, { npmCdn } from 'vite-plugin-monkey';

export default defineConfig({
  server: { open: true },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        match: ['https://example.org/*'],
        grant: (grants) => [...grants, 'GM_notification'],
      },
      scriptFile: 'example.user.js',
      metaFile: true,
      externalGlobals: {
        vue: npmCdn.jsdelivr({ name: 'Vue', path: 'dist/vue.global.prod.js' }),
      },
    }),
  ],
});
```

## 导出与类型 {#exports}

| 8.x | 9.x |
| --- | --- |
| `MonkeyOption` | `MonkeyOptions` |
| `util.dataUrl(code, ...args)` | `scriptDataUrl(code, ...args)` |
| `util.unimportPreset`、`util.unimportPresets.*` | `gmAutoImportPreset()` |
| `cdn.jsdelivr(name, path)` | `npmCdn.jsdelivr({ name, path })` |
| `monkeyWindow` | `userWindow` |
| `MonkeyWindow` | `UserWindow` |

`GM_xmlhttpRequest` 的 JSON 响应默认为 `unknown`。第三个泛型参数指定响应结构。

```ts
// src/main.ts
import { GM_xmlhttpRequest } from '$';

GM_xmlhttpRequest<'json', undefined, { answer: number }>({
  url: 'https://example.org/data.json',
  responseType: 'json',
  onload(event) {
    console.log(event.response.answer);
  },
});
```
