# Configuration {#configuration}

Only `entry` is required. By default, the plugin bundles your code and assets into a single `.user.js` file.

## Entry and script metadata {#options}

```ts
// vite.config.ts
import monkey from 'vite-plugin-monkey';

monkey({ entry: 'src/main.ts' });
```

| Option          | Default    | Usage                                                                                           |
| --------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `entry`         | Required   | Entry path relative to the Vite root                                                            |
| `devNamePrefix` | `'[dev] '` | Distinguish the development script from the installed release. Set to `''` to remove the prefix |

### userscript {#userscript}

Use `userscript.match` to choose where the script runs. Override the name, version and description from `package.json` in `userscript`.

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

Each `match` pattern produces one `@match` line. Reinstall the script after changing patterns. Put custom fields in `$extra`.

## GM APIs and permissions {#gm-api}

Import GM APIs from `$` to generate `@grant` entries at build time. This example counts visits across page loads.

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

The build adds `@grant GM_getValue` and `@grant GM_setValue`.

When building a library that uses GM APIs, add `$` to `build.rolldownOptions.external` so the consuming project resolves it.

### userscript.grant {#grants}

| `grant`           | Generated grants                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| Omitted           | All supported grants in development. Builds infer grants from GM API references and resource loading |
| `['GM_getValue']` | Only the listed grants                                                                               |
| `[]`              | No `@grant` entries                                                                                  |
| `'none'`          | Emit `@grant none`                                                                                   |
| `(grants) => …`   | Receive the inferred grants and return an array or `'none'`                                          |

If your explicit grants or callback result omit an API referenced by the script or a custom `cssInject`, the build warns and keeps your selection. The default CSS injector falls back to the DOM when `GM_addStyle` is unavailable, so you can omit that grant. The build fails if the plugin needs a missing grant to load a resource.

For a dynamic call to `GM_notification` through `userWindow[key]`, append the notification grant to the inferred list.

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  userscript: { grant: (grants) => [...grants, 'GM_notification'] },
});
```

### autoImportGmApi {#auto-import}

Enable `autoImportGmApi` to keep existing calls such as `GM_getValue()` without adding imports. This option is off by default and covers `GM`, `GM_*`, `userWindow` and `unsafeWindow`.

```ts
// vite.config.ts
monkey({ entry: 'src/main.ts', autoImportGmApi: true });
```

For TypeScript, replace `vite-plugin-monkey/client` with `vite-plugin-monkey/global` in `compilerOptions.types`.

If you already use `unplugin-auto-import`, leave `autoImportGmApi` off and add `gmAutoImportPreset()`.

```ts
// vite.config.ts
import AutoImport from 'unplugin-auto-import/vite';
import { gmAutoImportPreset } from 'vite-plugin-monkey';

AutoImport({ imports: [gmAutoImportPreset()] });
```

## Style injection {#style}

### cssInject {#css-inject}

To remove styles when a panel closes, use `cssInject` to give the `<style>` element an ID. By default, the build uses `GM_addStyle` when available and inserts a `<style>` element otherwise.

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

Pass a function or a function expression string to `cssInject`. It runs in the script and cannot capture config variables.

### Shadow DOM {#shadow-dom}

Page selectors cannot reach inside a shadow tree. Use `?style` to insert styles directly into the shadow root.

```ts
// src/main.ts
import createStyle from './panel.css?style';

const host = document.createElement('div');
document.body.append(host);
const shadow = host.attachShadow({ mode: 'open' });
shadow.append(createStyle());
```

Each `createStyle()` call creates a new `<style>` element with HMR support. Add `vite-plugin-monkey/style` to `compilerOptions.types`. Use `?inline` for CSS text.

## CDN dependencies {#dependencies}

Keep local imports during development and load large dependencies from a CDN in production to reduce the script size.

| File available on the CDN                                | Option                                     | How it loads                                      |
| -------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| A script exposing a global, such as `vue.global.prod.js` | [`externalGlobals`](#cdn)                  | `@require`                                        |
| A browser-ready ES module                                | [`externalImports`](#external-imports)     | Native `import` with optional `@resource` caching |
| Stylesheets, JSON, text or binary assets                 | [`externalResources`](#external-resources) | `@resource`                                       |

You can list the same import specifier in both `externalGlobals` and `externalImports`. During builds, the main script prefers `externalGlobals` and Workers use `externalImports`. This applies to both static and dynamic imports. Specifiers in `externalResources` must be distinct from those in either option.

Helpers such as `npmCdn.jsdelivr()` return a complete dependency configuration. Assign the result directly to the import specifier without wrapping it in `{ url: … }`. Use `path` to select a file in the package or omit it to use the entry resolved by Vite.

- For `externalGlobals`, specify the global binding with `name`, as in `npmCdn.jsdelivr({ name: 'Vue', path: 'dist/vue.global.prod.js' })`.
- For `externalImports`, control caching with `resource`, as in `npmCdn.unpkg({ resource: false })`.
- For `externalResources`, set the resource name and loader with `npmCdn.jsdelivr({ name: 'theme', loader: 'css' })`.

For manual configuration, `url` accepts a string or a `CdnLink` object. In `externalGlobals`, `url` also accepts an array. Use `npmCdn.jsdelivr({ path }).url` for an individual link in the array.

For a custom CDN, use the following `vueLink` in `{ url: vueLink }`. The `resolve` function receives `{ name, version, importName, resolveName }` and returns a string or a `Promise<string>`. The plugin passes the explicit `path` or the package entry resolved by Vite as `resolveName`.

```ts
import type { CdnLink } from 'vite-plugin-monkey';

const vueLink: CdnLink = {
  path: 'dist/vue.esm-browser.prod.js',
  resolve: ({ name, version, resolveName }) =>
    `https://cdn.example.com/${name}@${version}/${resolveName}`,
};
```

`local` defaults to `true`. Set `local: false` if the CDN file differs in path or content from the installed npm package file. Of the built-in helpers, only `npmCdn.cdnjs()` sets this option. To resolve a URL manually, use `npmCdn.jsdelivr().url.resolve(context)`.

### externalGlobals {#cdn}

With Vue loaded via `@require`, `import { version } from 'vue'` reads `Vue.version`. URL arrays load in order.

`name` accepts a global variable name such as `Vue` or a dotted path such as `window.Vue`. Other JavaScript expressions are unsupported.

In `externalGlobals`, the `npmCdn` helpers accept JavaScript source strings in `before` and `after`. The plugin converts them to data URLs and emits the `@require` entries in order, starting with `before`, then the CDN script, then `after`. Both options are independent. Unused dependencies omit both scripts. See [Mixing IIFE and UMD scripts](./notes#mixed-iife-and-umd-at-require).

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

If Element Plus cannot find Vue, see [Mixing IIFE and UMD scripts](./notes#mixed-iife-and-umd-at-require).

### externalImports {#external-imports}

Rolldown bundles local JavaScript into one chunk for the main script and one per Worker. A static import of an external module can load at startup even when it appears inside a local module loaded with `import()`. To defer the request, call `import()` on the external module itself.

To load Vue on demand in the main script, remove `externalGlobals.vue`, use the configuration below and call `import('vue')` where needed. If you keep `externalGlobals.vue` from the previous example, both the main script and Workers can use `import { version } from 'vue'`, and only Workers load the ESM file below.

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

`resource` controls whether the script caches the module through `@resource`.

- `'auto'` (the default) inspects the module at build time. The plugin keeps the original URL if the module contains static imports, dynamic imports (including `import(variable)`), re-exports from other modules or `import.meta`. It caches other modules when permissions allow.
- `false` skips inspection and imports the original URL directly. Use this to avoid build-time CDN requests.
- `true` forces caching without inspection. Use this for modules you know can run independently from a Blob URL.

Caching requires `GM_getResourceText`. If you omit `userscript.grant`, the plugin adds this permission as needed. In automatic mode, `grant: 'none'` or a grant array without this permission skips inspection and uses the original URL. A grant callback receives the proposed permissions after inspection. If it removes this permission, automatic imports also revert to the original URL. The build still fails if `resource: true` or another resource requires the missing permission.

Automatic inspection only runs for imports retained in the build. The main script and Workers share the result for each URL. For CDN links with `local: true`, the plugin reads the matching file in the installed npm package first and fetches the CDN URL only if the file is missing. Fixed URLs and links with `local: false` use `fetch` directly. If reading, fetching or parsing fails, the plugin warns and keeps the original URL. Cached modules still use the CDN URL in `@resource`.

### externalResources {#external-resources}

Use `externalResources` when a file already has a URL. The plugin matches the exact import specifier, including any suffix such as `?url`, and generates an `@resource` entry for that URL. You don't need to publish a copy of the file with your script. To publish assets generated by Vite, see [`assetPublicPath`](#worker).

Set `name` to override the resource name. Choose `css`, `json`, `raw` or `url` for `loader`. If you omit it, the plugin checks the following in order.

1. Imports with `?raw` or `?url` use `raw` or `url`, respectively.
2. Files ending in `.css` or `.json` use `css` or `json`, respectively. For external CSS imports with `?inline`, the plugin uses `raw` to return the resource text without compiling or injecting it.
3. Vite's built-in static assets (such as `.svg`, `.woff2` and `.txt`) and files matched by [`assetsInclude`](https://vite.dev/config/shared-options.html#assetsinclude) use `url`. Use `?raw` to read the text instead.

The plugin checks the filename in the resource URL first. If the URL has no extension, it checks the resolved package filename or, for a fixed URL, the import specifier. Specify `loader` explicitly if none of the rules match.

In this example, the plugin recognizes the `.css` extension, loads the Element Plus stylesheet from a CDN and injects it into the page.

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

## Build and publish {#output}

### scriptFile, metaFile and localFile {#watch}

Use `scriptFile` for a stable download filename. Point `@updateURL` at the `.meta.js` file generated by `metaFile` to download only the header during update checks.

```ts
// vite.config.ts
monkey({ entry: 'src/main.ts', scriptFile: 'example.user.js', metaFile: true });
```

`scriptFile` is relative to `build.outDir` and defaults to `<package-name>.user.js`. `metaFile` defaults to `false` and also accepts a filename or a synchronous function `(scriptFile) => string`.

For bugs that only affect the built script, `--watch` rebuilds on save.

```sh
pnpm exec vite build --watch
```

`localFile` applies only to `--watch` builds that write to disk. It defaults to `true`. The plugin keeps the directory and replaces the trailing `.user.js` or `.js` in `scriptFile` with `.local.user.js`. If neither suffix is present, it appends `.local.user.js`.

Install `dist/example.local.user.js` once and allow local file access. This local installer loads `example.user.js` via `@require`, so you can refresh the target page after each build. Publish `example.user.js`.

Set `localFile: false` to skip the local installer. You can also supply a filename such as `'install/dev.user.js'` or a synchronous function that derives the filename from `scriptFile`. The path is relative to `build.outDir` and must differ from `scriptFile` and `metaFile`.

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  scriptFile: 'example.user.js',
  localFile: (scriptFile) => `install/${scriptFile}`,
});
```

### assetPublicPath {#worker}

By default, the plugin inlines images, fonts, WASM and workers in `.user.js`. If your project includes large WASM files, large workers or several fonts, set `assetPublicPath` to the absolute HTTP(S) URL of the directory where you'll publish the assets. The plugin emits separate files in `dist` and combines the directory URL with each output filename to generate `@resource` entries, keeping `.user.js` small.

If the generated JavaScript glue code fails to load WASM or the build reports `Unresolved import.meta`, see [How do I fix a WASM loading error?](./notes#wasm).

You can use `externalResources` and `assetPublicPath` together. For example, load a stylesheet from a CDN and publish local fonts and workers alongside your script.

| Use case                                                                                                         | Option                                                                     |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Use an existing font URL for `import font from './font.woff2?url'`                                               | [`externalResources`](#external-resources) with the key `./font.woff2?url` |
| Publish a font referenced by `url('./font.woff2')` in local CSS or by `new URL('./font.woff2', import.meta.url)` | `assetPublicPath`                                                          |
| Publish a worker and the assets it references                                                                    | `assetPublicPath`                                                          |

Local JS modules loaded on the main thread with `import('./lazy.ts')` stay in `.user.js`. The `?inline` and `?raw` queries keep their usual behavior. With `?worker&inline`, the worker code stays inline, but its assets can still be emitted separately.

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  assetPublicPath: 'https://github.com/owner/repo/releases/download/v1.0.0/',
});
```

For this configuration, attach the script and assets from `dist` to the GitHub release tagged `v1.0.0`. Keep the filenames intact. If you set [`userscript.grant`](#grants) explicitly, include `GM_getResourceURL` to read these resources.

All workers run as native module workers. When you create one, the main thread reads its external entry and cached ES modules with `GM_getResourceText`, and its external assets with `GM_getResourceURL`. If you set `userscript.grant` manually, include the APIs your worker needs.

The userscript caches worker entry and dependency Blob URLs for the lifetime of the page. Each worker instance has its own module state. Before creating the worker entry Blob, the main thread replaces placeholders for assets and cached modules with their Blob URLs. This covers static imports, re-exports and dynamic imports.

If a placeholder conflicts with a string in a worker, the plugin appends the same suffix (such as `:0`) to all automatically generated resource names in the build. The `@resource` declarations and GM calls use these names. Published URLs and names you specify in `userscript.resource` or `externalResources.name` stay unchanged.

For modules cached through `@resource` in `externalImports`, even a dynamic import reads the GM cache when the worker is created. A missing resource can cause `new Worker()` to throw immediately. A module used only by `import()` still runs on first import.

The plugin requests static assets with `GM_getResourceURL(name, false)`. For data URLs, it sets the MIME type inferred at build time. It reuses Blob URLs unchanged. Streaming WASM requires the manager-provided Blob to have the MIME type `application/wasm`.

Native workers can receive messages during top-level `await`. If the worker sets up its message handler after asynchronous initialization, wait for a ready signal from the worker before sending the first request.

Keep the same `?worker` import when publishing a worker separately.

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

By default, `.meta.js` and `.user.js` share a header. To reduce the size of update checks, use `transformMetadata` to omit `@resource` entries from `.meta.js` only.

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

`target` is `serve`, `build`, `meta` or `local`. Return `[key, ...values][]` for automatic formatting, omitting `@` from keys, or return the full header with both delimiters. Async functions are supported.

## Native globals {#runtime}

Some sites load polyfills that replace built-in globals such as `Map` and `Set`. If a polyfill deviates from the JavaScript specification, userscripts that rely on those globals may fail only on those sites.

Use `nativeGlobals` to select the identifiers to replace. In this example, `new Map()` uses the native `Map` from an iframe. Explicit references to `window.Map` and locally declared variables keep their original meaning.

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: { names: ['Map'] },
});
```

| Option                 | Default    | Usage                                                                                                              |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------ |
| `nativeGlobals.names`  | Required   | List the global identifiers to replace. Omit `nativeGlobals` or set `names: []` to disable replacement             |
| `nativeGlobals.source` | `'iframe'` | Use an iframe for all names. Set `'polyfill'` to use `core-js-pure` for supported names and an iframe for the rest |
