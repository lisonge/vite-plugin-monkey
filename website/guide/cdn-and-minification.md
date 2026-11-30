# CDN and Minification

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

Each `npmCdn` method returns a complete configuration using the installed package version. Specify `global` for an `externalGlobals` entry loaded with `@require`, or `loader` for an `externalResources` entry loaded with `@resource`. Loaders are `css`, `json`, `raw` and `url`. Calling a method without a loading method, or supplying both, is rejected.

Select a CDN with `npmCdn.jsdelivr(options)`, `npmCdn.unpkg(options)`, `npmCdn.jsdelivrFastly(options)`, `npmCdn.cdnjs(options)` or `npmCdn.npmmirror(options)`. `npmCdn` itself is an object and cannot be called directly. All methods accept the same `global` / `loader` and optional `path` options; there is no `provider` option.

When `path` is omitted, the plugin uses Vite's `createIdResolver` during the build, after configuration is complete. It follows the build environment's aliases, export conditions and `mainFields`, without running the full user plugin pipeline or transforming the file. Aliases must lead to an installed npm package; its actual package name and version are used in the CDN URL.

For npm mirrors, an explicit `path` is relative to the npm package root, even for submodule imports. It does not need to be exported or installed locally, and the package does not need a resolvable default entry. For example, `preact/hooks` uses the name and version from `preact/package.json`, with `path: 'hooks/dist/hooks.umd.js'` selecting its UMD build. Vite's default resolution does not automatically select a UMD/IIFE build for `global` dependencies.

[cdnjs](https://cdnjs.com/about) only serves libraries and files added to its catalog. Its `path` is relative to the library/version directory, so it usually needs an explicit path instead of the Vite-resolved npm path. The helper uses the installed npm package's name and version without mapping them to different cdnjs library names. For example:

```ts
externalGlobals: {
  jquery: npmCdn.cdnjs({ global: 'jQuery', path: 'jquery.min.js' }),
},
externalResources: {
  'normalize.css': npmCdn.npmmirror({ loader: 'css' }),
},
```

cdnjs URLs use `https://cdnjs.cloudflare.com/ajax/libs/{name}/{version}/{path}`; npmmirror URLs use `https://registry.npmmirror.com/{name}/{version}/files/{path}`.

Configure other CDNs or multiple URLs with a full dependency object; its URL functions receive `PackageContext`. `resolveName` is the Vite-resolved package-relative file. For custom resource processing, import with `raw` or `url` and handle the value in application code.

For emitted WASM, image and font files, set assets to { publicPath: 'https://example.com/releases/v1/' }. Upload assets before publishing the userscript. Resource names follow emitted filenames; conflicting names or whitespace are rejected. Explicit ?inline and ?raw retain their behavior. These settings only affect production.

Vite build.minify controls minification; the plugin defaults it to false. Keep readable output when required by your distribution site.

Resource mode defaults to `[name]-[hash][extname]`, placing assets beside the userscript. Set `publicPath` to a GitHub Release download directory such as `https://github.com/OWNER/REPO/releases/download/v1.0.0/`, then upload the script and assets individually. An explicit `build.rolldownOptions.output.assetFileNames` takes precedence, including string and function values. Custom subdirectories require matching hosting paths.
