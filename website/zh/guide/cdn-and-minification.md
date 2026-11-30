# CDN 与压缩

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: npmCdn.jsdelivr({ global: 'Vue', path: 'dist/vue.global.prod.js' }),
  },
  externalResources: {
    'element-plus/dist/index.css': npmCdn.unpkg({ loader: 'css' }),
  },
});
```

`npmCdn` 的各个方法返回使用已安装包版本的完整配置。传入 `global` 的结果放入 `externalGlobals`，通过 `@require` 加载全局库；传入 `loader` 的结果放入 `externalResources`，通过 `@resource` 读取资源。loader 为 `css`、`json`、`raw` 和 `url`。调用方法时不填写加载方式或同时填写两者都会报错。

通过 `npmCdn.jsdelivr(options)`、`npmCdn.unpkg(options)`、`npmCdn.jsdelivrFastly(options)`、`npmCdn.cdnjs(options)` 或 `npmCdn.npmmirror(options)` 显式选择 CDN。`npmCdn` 本身是对象，不能直接调用。各方法均接受 `global` / `loader` 和可选的 `path`，不再使用 `provider` 参数。

省略 `path` 时，插件在配置完成后的构建阶段使用 Vite 的 `createIdResolver`，遵循当前构建环境的 alias、导出条件和 `mainFields`。这一步只定位文件，不执行完整的用户插件链或文件转换。alias 必须指向已安装的 npm 包，CDN URL 使用目标包的实际名称和版本。

对于 npm 镜像，显式 `path` 相对于 npm 包根目录，导入子模块时也一样。目标文件无需列在 `exports` 中或安装到本地，包也无需提供可解析的默认入口。例如 `preact/hooks` 使用 `preact/package.json` 中的名称和版本，`path: 'hooks/dist/hooks.umd.js'` 选择它的 UMD 文件。Vite 默认解析不会自动为 `global` 依赖选择 UMD/IIFE 文件。

[cdnjs](https://cdnjs.com/about) 只提供已收录的库和文件，其 `path` 相对于库版本目录，通常需要显式指定，不能直接沿用 Vite 解析的 npm 文件路径。helper 使用已安装 npm 包的名称和版本，不会自动映射到其他 cdnjs 库名。例如：

```ts
externalGlobals: {
  jquery: npmCdn.cdnjs({ global: 'jQuery', path: 'jquery.min.js' }),
},
externalResources: {
  'normalize.css': npmCdn.npmmirror({ loader: 'css' }),
},
```

cdnjs URL 格式为 `https://cdnjs.cloudflare.com/ajax/libs/{name}/{version}/{path}`，npmmirror 为 `https://registry.npmmirror.com/{name}/{version}/files/{path}`。

其他 CDN 或多个 URL 可以使用完整依赖对象配置，其 URL 函数接收 `PackageContext`，`resolveName` 表示 Vite 解析得到的包内文件路径。需要自定义处理资源时，用 `raw` 或 `url` 导入，再在业务代码中处理。

WASM、图片、字体产物需要外置时，设置 assets 为 { publicPath: 'https://example.com/releases/v1/' }。先上传资源再发布脚本；资源名使用产物文件名，冲突或空白字符会报错。显式 ?inline、?raw 保持原有语义。这些设置仅作用于生产构建。

压缩由 Vite build.minify 控制，插件默认 false。发布站要求可读源码时请保持关闭。

resource 模式默认使用 `[name]-[hash][extname]` 将资源平铺到输出目录。只需将 `publicPath` 设置为 GitHub Release 下载目录（例如 `https://github.com/OWNER/REPO/releases/download/v1.0.0/`），然后把脚本与资源分别上传到该 Release。用户设置的 `build.rolldownOptions.output.assetFileNames` 优先，包括字符串和函数；自定义目录时需确保托管地址与输出路径一致。
