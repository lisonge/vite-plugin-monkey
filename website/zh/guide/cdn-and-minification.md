# CDN 与压缩

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
    },
  },
  externalResources: {
    'element-plus/dist/index.css': { loader: 'css', url: npmCdn.unpkg() },
  },
});
```

`npmCdn` 的各个方法只接受可选的 `path`，始终返回 URL 解析函数，由插件在构建时传入已安装包的名称、版本和文件路径。全局依赖写成 `{ global, url }`，通过 `@require` 加载；资源依赖写成 `{ loader, url }`，通过 `@resource` 读取。loader 为 `css`、`json`、`raw` 和 `url`。`global` 和 `loader` 不再作为 CDN helper 参数。

导入名包含 `?url` 或 `?raw` 时，可以省略 loader。例如，通过 `@resource` 缓存 FFmpeg 的 ESM core 和 WASM，无需手写 CDN 版本、文件路径或资源下载代码：

```ts
externalResources: {
  '@ffmpeg/core?url': { url: npmCdn.jsdelivr() },
  '@ffmpeg/core/wasm?url': { url: npmCdn.jsdelivr() },
},
```

业务代码使用 `import coreURL from '@ffmpeg/core?url'` 和 `import wasmURL from '@ffmpeg/core/wasm?url'`，再传给 `ffmpeg.load({ coreURL, wasmURL })`。`@ffmpeg/core` 需要安装在项目中，CDN 地址使用其已安装版本。

远程 ESM 导入可配置 `externalImports: { vue: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) }`。业务代码可以使用 `import { createApp } from 'vue'` 或 `const { createApp } = await import('vue')`：构建时使用 CDN URL，开发时使用本地包，无需 global。静态导入会等待远程依赖就绪后执行所在模块，懒加载分块仍然延迟加载。helper 返回的是函数，而不是立即生成的 URL；插件会在构建时传入包信息。传空对象或无参数调用也返回 URL 解析函数，这些函数还可用于依赖对象的 `url` 字段。

`externalImports` 应选择浏览器可直接加载的 ESM。helper 仅生成 URL，不转换 CommonJS，也不改写远程模块中的裸包导入；加载受浏览器 CORS/CSP 约束。匹配行为见[配置说明](./configuration)。

自包含单文件 ESM 还可以使用 `externalImports: { vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }), resource: true } }`，通过 `@resource` 缓存后从 Blob 加载。`npmCdn` 仍只生成 URL 解析函数，资源加载方式由外层配置决定。权限和模块限制见[配置说明](./configuration)。

通过 `npmCdn.jsdelivr(options)`、`npmCdn.unpkg(options)`、`npmCdn.jsdelivrFastly(options)`、`npmCdn.cdnjs(options)` 或 `npmCdn.npmmirror(options)` 显式选择 CDN。`npmCdn` 本身是对象，不能直接调用。各方法均只接受可选的 `path`，不使用 `provider` 参数。

省略 `path` 时，插件在配置完成后的构建阶段使用 Vite 的 `createIdResolver`，遵循当前构建环境的 alias、导出条件和 `mainFields`。这一步只定位文件，不执行完整的用户插件链或文件转换。alias 必须指向已安装的 npm 包，CDN URL 使用目标包的实际名称和版本。

对于 npm 镜像，显式 `path` 相对于 npm 包根目录，导入子模块时也一样。目标文件无需列在 `exports` 中或安装到本地，包也无需提供可解析的默认入口。例如 `preact/hooks` 使用 `preact/package.json` 中的名称和版本，`path: 'hooks/dist/hooks.umd.js'` 选择它的 UMD 文件。Vite 默认解析不会自动为 `global` 依赖选择 UMD/IIFE 文件。

[cdnjs](https://cdnjs.com/about) 只提供已收录的库和文件，其 `path` 相对于库版本目录，通常需要显式指定，不能直接沿用 Vite 解析的 npm 文件路径。helper 使用已安装 npm 包的名称和版本，不会自动映射到其他 cdnjs 库名。例如：

```ts
externalGlobals: {
  jquery: { global: 'jQuery', url: npmCdn.cdnjs({ path: 'jquery.min.js' }) },
},
externalResources: {
  'normalize.css': { loader: 'css', url: npmCdn.npmmirror() },
},
```

cdnjs URL 格式为 `https://cdnjs.cloudflare.com/ajax/libs/{name}/{version}/{path}`，npmmirror 为 `https://registry.npmmirror.com/{name}/{version}/files/{path}`。

其他 CDN 或多个 URL 可以使用完整依赖对象配置，其 URL 函数接收 `PackageContext`，`resolveName` 表示 Vite 解析得到的包内文件路径。需要自定义处理资源时，用 `raw` 或 `url` 导入，再在业务代码中处理。

WASM、图片、字体产物需要外置时，设置 assetPublicPath 为 'https://example.com/releases/v1/'。先上传资源再发布脚本；资源名使用 `asset:<产物文件名>`，冲突或空白字符会报错。显式 ?inline、?raw 保持原有语义。这些设置仅作用于生产构建。

压缩由 Vite build.minify 控制，插件默认 false。未压缩的用户脚本和 Worker 代码保留可读变量名、缩进与换行，移除代码注释和多余空行；userscript 元数据注释保留。字符串与模板字面量中的内容（包括空白）保持不变。

resource 模式默认使用 `[name]-[hash][extname]` 将资源平铺到输出目录。只需将 `assetPublicPath` 设置为 GitHub Release 下载目录（例如 `https://github.com/OWNER/REPO/releases/download/v1.0.0/`），然后把脚本与资源分别上传到该 Release。用户设置的 `build.rolldownOptions.output.assetFileNames` 优先，包括字符串和函数；自定义目录时需确保托管地址与输出路径一致。
