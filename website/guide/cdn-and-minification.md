# CDN and Minification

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

Each `npmCdn` method accepts only an optional `path` and always returns a URL resolver. The plugin supplies the installed package name, version and file path during builds. Configure global dependencies as `{ global, url }` for `@require`, and resources as `{ loader, url }` for `@resource`. Loaders are `css`, `json`, `raw` and `url`. The CDN helper no longer accepts `global` or `loader`.

Import names containing `?url` or `?raw` can omit the loader. For example, cache FFmpeg's ESM core and WASM through `@resource` without specifying CDN versions, file paths or download code:

```ts
externalResources: {
  '@ffmpeg/core?url': { url: npmCdn.jsdelivr() },
  '@ffmpeg/core/wasm?url': { url: npmCdn.jsdelivr() },
},
```

Use `import coreURL from '@ffmpeg/core?url'` and `import wasmURL from '@ffmpeg/core/wasm?url'` in application code, then call `ffmpeg.load({ coreURL, wasmURL })`. Install `@ffmpeg/core` in the project; CDN URLs use its installed version.

For remote ESM imports, use `externalImports: { vue: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) }`. Application code can use `import { createApp } from 'vue'` or `const { createApp } = await import('vue')`. Builds use the CDN URL, while development uses the local package. Static imports wait for the remote dependency before executing the importing module; lazy chunks retain deferred loading. No global name is needed. The helper returns a function, not an immediate URL; the plugin supplies package information at build time. Empty options and no-argument calls also return a URL resolver. These resolvers can additionally be used in dependency objects' `url` fields.

Choose browser-ready ESM for `externalImports`. The helper only generates a URL: it does not convert CommonJS or rewrite bare imports inside remote modules. Browser CORS/CSP restrictions apply. See [configuration](./configuration) for matching behavior.

For self-contained single-file ESM, use `externalImports: { vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }), resource: true } }` to cache it through `@resource` and load it as a Blob module. `npmCdn` still only generates a URL resolver; the enclosing configuration selects resource loading. See [configuration](./configuration) for grants and module restrictions.

Select a CDN with `npmCdn.jsdelivr(options)`, `npmCdn.unpkg(options)`, `npmCdn.jsdelivrFastly(options)`, `npmCdn.cdnjs(options)` or `npmCdn.npmmirror(options)`. `npmCdn` itself is an object and cannot be called directly. All methods accept only an optional `path`; there is no `provider` option.

When `path` is omitted, the plugin uses Vite's `createIdResolver` during the build, after configuration is complete. It follows the build environment's aliases, export conditions and `mainFields`, without running the full user plugin pipeline or transforming the file. Aliases must lead to an installed npm package; its actual package name and version are used in the CDN URL.

For npm mirrors, an explicit `path` is relative to the npm package root, even for submodule imports. It does not need to be exported or installed locally, and the package does not need a resolvable default entry. For example, `preact/hooks` uses the name and version from `preact/package.json`, with `path: 'hooks/dist/hooks.umd.js'` selecting its UMD build. Vite's default resolution does not automatically select a UMD/IIFE build for `global` dependencies.

[cdnjs](https://cdnjs.com/about) only serves libraries and files added to its catalog. Its `path` is relative to the library/version directory, so it usually needs an explicit path instead of the Vite-resolved npm path. The helper uses the installed npm package's name and version without mapping them to different cdnjs library names. For example:

```ts
externalGlobals: {
  jquery: { global: 'jQuery', url: npmCdn.cdnjs({ path: 'jquery.min.js' }) },
},
externalResources: {
  'normalize.css': { loader: 'css', url: npmCdn.npmmirror() },
},
```

cdnjs URLs use `https://cdnjs.cloudflare.com/ajax/libs/{name}/{version}/{path}`; npmmirror URLs use `https://registry.npmmirror.com/{name}/{version}/files/{path}`.

Configure other CDNs or multiple URLs with a full dependency object; its URL functions receive `PackageContext`. `resolveName` is the Vite-resolved package-relative file. For custom resource processing, import with `raw` or `url` and handle the value in application code.

For emitted WASM, image and font files, set assetPublicPath to 'https://example.com/releases/v1/'. Upload assets before publishing the userscript. Resource names use `asset:<output filename>`; conflicting names or whitespace are rejected. Explicit ?inline and ?raw retain their behavior. These settings only affect production.

Vite build.minify controls minification; the plugin defaults it to false. Unminified userscripts and Worker code retain readable names, indentation and line breaks, while code comments and redundant blank lines are removed. Userscript metadata comments are preserved. Literal contents, including whitespace in strings and templates, are unchanged.

Resource mode defaults to `[name]-[hash][extname]`, placing assets beside the userscript. Set `assetPublicPath` to a GitHub Release download directory such as `https://github.com/OWNER/REPO/releases/download/v1.0.0/`, then upload the script and assets individually. An explicit `build.rolldownOptions.output.assetFileNames` takes precedence, including string and function values. Custom subdirectories require matching hosting paths.
