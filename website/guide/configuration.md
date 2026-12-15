# Configuration {#configuration}

Only `entry` is required. By default, the plugin bundles your code and assets into a single `.user.js` file.

## Entry and script metadata {#options}

```ts
// vite.config.ts
import monkey from 'vite-plugin-monkey';

monkey({ entry: 'src/main.ts' });
```

| Option | Default | Usage |
| --- | --- | --- |
| `entry` | Required | Entry path relative to the Vite root |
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
    "types": ["vite/client", "vite-plugin-monkey/client"]
  }
}
```

The build adds `@grant GM_getValue` and `@grant GM_setValue`.

When building a library that uses GM APIs, add `$` to `build.rolldownOptions.external` so the consuming project resolves it.

### userscript.grant {#grants}

| `grant` | Generated grants |
| --- | --- |
| Omitted | All supported grants in development. Builds infer grants from GM API references and resource loading |
| `['GM_getValue']` | Only the listed grants |
| `[]` | No `@grant` entries |
| `'none'` | Emit `@grant none`. The build fails if grants are required |
| `(grants) => …` | Receive the inferred grants and return an array or `'none'` |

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

| File available on the CDN | Option | How it loads |
| --- | --- | --- |
| A script exposing a global, such as `vue.global.prod.js` | [`externalGlobals`](#cdn) | `@require` |
| A browser-ready ES module | [`externalImports`](#external-imports) | Native `import` with optional `@resource` caching |
| Stylesheets, JSON, text or binary assets | [`externalResources`](#external-resources) | `@resource` |

Choose one method per import specifier. Pass a URL to `url`, use `npmCdn` to generate one from the installed package version, or supply a custom `({ name, version, importName, resolveName }) => string | Promise<string>` function.

### externalGlobals {#cdn}

With Vue loaded via `@require`, `import { version } from 'vue'` reads `Vue.version`. URL arrays load in order.

`name` accepts a global variable name such as `Vue` or a dotted path such as `window.Vue`. Other JavaScript expressions are unsupported.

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

If Element Plus cannot find Vue, see [Mixing IIFE and UMD scripts](./notes#mixed-iife-and-umd-at-require).

### externalImports {#external-imports}

To load Vue on demand, replace `externalGlobals.vue` with `externalImports` and call `import('vue')` where needed. Set `resource: true` to cache self-contained ESM via `@resource`.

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
    'element-plus/dist/index.css': { url: npmCdn.unpkg() },
  },
});
```

```ts
// src/main.ts
import 'element-plus/dist/index.css';
```

## Build and publish {#output}

### scriptFile and metaFile {#watch}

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

Install `dist/example.local.user.js` once and allow local file access. It loads the local `example.user.js` via `@require`, so you can refresh the target page after each build. Publish `example.user.js`.

### assetPublicPath {#worker}

By default, the plugin inlines images, fonts, WASM and workers in `.user.js`. If your project includes large WASM files, large workers or several fonts, set `assetPublicPath` to the absolute HTTP(S) URL of the directory where you'll publish the assets. The plugin emits separate files in `dist` and combines the directory URL with each output filename to generate `@resource` entries, keeping `.user.js` small.

You can use `externalResources` and `assetPublicPath` together. For example, load a stylesheet from a CDN and publish local fonts and workers alongside your script.

| Use case | Option |
| --- | --- |
| Use an existing font URL for `import font from './font.woff2?url'` | [`externalResources`](#external-resources) with the key `./font.woff2?url` |
| Publish a font referenced by `url('./font.woff2')` in local CSS or by `new URL('./font.woff2', import.meta.url)` | `assetPublicPath` |
| Publish a worker, its JS chunks and the assets it references | `assetPublicPath` |

Local JS modules loaded on the main thread with `import('./lazy.ts')` stay in `.user.js`. The `?inline` and `?raw` queries keep their usual behavior. With `?worker&inline`, the worker code stays inline, but its assets can still be emitted separately.

```ts
// vite.config.ts
monkey({
  entry: 'src/main.ts',
  assetPublicPath: 'https://github.com/owner/repo/releases/download/v1.0.0/',
});
```

For this configuration, attach the script and assets from `dist` to the GitHub release tagged `v1.0.0`. Keep the filenames intact. If you set [`userscript.grant`](#grants) explicitly, include `GM_getResourceURL` to read these resources.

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

| Option | Default | Usage |
| --- | --- | --- |
| `nativeGlobals.names` | Required | List the global identifiers to replace. Omit `nativeGlobals` or set `names: []` to disable replacement |
| `nativeGlobals.source` | `'iframe'` | Use an iframe for all names. Set `'polyfill'` to use `core-js-pure` for supported names and an iframe for the rest |
