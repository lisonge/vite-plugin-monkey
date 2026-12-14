# Configuration

Version 9 rejects unknown options without legacy aliases. Vite owns ports, HMR, target, minify and outDir.

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';
monkey({
  entry: 'src/main.ts',
  userscript: { name: 'Example', match: ['https://www.google.com/*'] },
  devNamePrefix: '[dev] ',
  scriptFile: 'example.user.js',
  metaFile: true,
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
    },
  },
  externalResources: {
    'normalize.css': { loader: 'css', url: npmCdn.jsdelivr() },
  },
});
```

| Option              | Contract                                                                                |
| ------------------- | --------------------------------------------------------------------------------------- |
| entry               | Required file relative to Vite root                                                     |
| userscript          | Metadata object with optional grants (none, array or callback)                          |
| transformMetadata   | Edit metadata entries or return a complete comment per output                           |
| devNamePrefix       | '[dev] ' by default; empty string disables it                                           |
| scriptFile          | Package name plus .user.js; scoped names use hyphens                                    |
| metaFile            | Optional metadata file. Accepts a boolean, filename or callback                         |
| assetPublicPath     | Omit assetPublicPath to inline; set assetPublicPath for resources                       |
| externalGlobals     | Production-only global libraries loaded with @require                                   |
| externalResources   | Production-only resources loaded with @resource                                         |
| externalImports     | Build-only static and dynamic import mappings to ESM URLs                               |
| cssInject           | Function or callable JS expression string. Defaults to GM_addStyle with a DOM fallback. |
| autoImportGmApi     | [Automatically import GM APIs from `$`](./gm-api#auto-import). Defaults to `false`.     |
| nativeGlobals       | Names to inject when referenced without a local binding; default `[]`                   |
| nativeGlobalsSource | `'iframe'` (default) or `'polyfill'`                                                    |

Output paths must remain inside outDir. Public option objects have named exported types.

Development entry URLs preserve spaces, Unicode and `%` in file paths. Entries outside Vite root use `/@fs/` and remain subject to `server.fs.allow`. Vite's module loader currently does not support `#` in source filenames, even when the URL encodes it as `%23`.

## Metadata filename

Omit `metaFile` or set it to `false` to skip the separate metadata file. Set it to `true` to derive a `.meta.js` filename, or pass a string to specify a fixed filename.

To customize the name, pass a synchronous callback with the signature `(scriptFile: string) => string`. It receives the full script filename relative to `outDir`, including any subdirectories and the extension. The plugin calls it once when resolving the configuration and reuses the result for watch rebuilds.

```ts
monkey({
  entry: 'src/main.ts',
  scriptFile: 'scripts/example.user.js',
  metaFile: (file) => file.replace(/\.user\.js$/, '.update.js'),
});
```

This writes `scripts/example.user.js` and `scripts/example.update.js`. If you omit `scriptFile` and the package name is `@foo/bar`, the callback receives `foo-bar.user.js` and returns `foo-bar.update.js`.

Return a non-empty filename relative to `outDir`. It must stay inside `outDir` and differ from `scriptFile`.

## Native globals

Some host pages replace built-ins such as `Map`, breaking the Vite client or application dependencies. Configure the names that should use separate implementations:

```ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: ['Map', 'Set', 'console', 'XMLHttpRequest'],
});
```

The default `nativeGlobalsSource: 'iframe'` obtains these values from one shared hidden same-origin iframe, without a fixed name allowlist. The iframe remains attached so APIs such as XHR keep working. Window methods such as `fetch` are bound to their window; constructors retain their prototypes. Workers use their own globals. Objects belong to a different realm, so cross-realm `instanceof` checks can differ. Names such as `window`, `document`, and `location` refer to the child window's objects; properties absent from that window remain `undefined`.

In development and production, the plugin injects one named import from a shared virtual module, containing only names with unbound references. Local declarations (including `class Map {}`), imports and parameters retain their scope. Property access such as `window.Map` is unchanged. The plugin does not replace the host page's globals. Development also covers the Vite client and optimized dependencies; production initializes the replacements before its module loader.

With `nativeGlobalsSource: 'polyfill'`, the plugin prefers a compatible implementation for each name and falls back to the shared iframe when no suitable mapping exists. The current implementation uses `core-js-pure`. Install it in your project if any configured name has a mapping.

```sh
pnpm add core-js-pure
```

```ts
monkey({
  entry: 'src/main.ts',
  nativeGlobals: ['Map', 'Set', 'console', 'XMLHttpRequest', 'fetch'],
  nativeGlobalsSource: 'polyfill',
});
```

In this example, `Map` and `Set` come from `core-js-pure`. The shared iframe supplies `console`, `XMLHttpRequest`, and `fetch`. Globals such as `Object`, `Array`, and `String` also use the iframe because their package entries only export method namespaces. If every name has a mapping, the plugin skips iframe creation. If all names come from the iframe, you can skip installing `core-js-pure`.

If a mapped entry cannot be resolved, the plugin reports an error with installation instructions. It never installs dependencies automatically. The plugin handles CommonJS conversion and merges only the required `core-js-pure` entries into `optimizeDeps.include`, preserving existing entries and removing duplicates. Conflicting `optimizeDeps.exclude` entries produce an error.

core-js-pure is a compatibility implementation and may reuse existing native capabilities; it is not a fresh browser realm. Its own modules and shared development prebundle helpers are excluded from injection to avoid initialization cycles.

The public entries of core-js-pure 3.51.0 have been audited, covering 52 mapped names including the named Error constructors, RegExp, JSON, Reflect, globalThis, and self. Explicitly configuring Observable, compositeKey, or compositeSymbol selects its early-proposal `full` entry. See the [entry audit](./native-globals-core-js) for the complete mapping, exclusions, and behavioral differences.

## Metadata and permissions

`userscript` accepts an object only. Use Vite's `defineConfig` to compute initial fields based on the build mode. Package metadata supplies defaults. The script and meta file share the same values by default. Use `$extra` for custom fields other than `grant`.

```ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig(({ command, mode }) => ({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        description: command === 'serve' ? 'Development' : mode,
        match: ['https://www.google.com/*'],
      },
    }),
  ],
}));
```

### Custom metadata output {#transform-metadata}

The plugin calls `transformMetadata({ target, entries })` separately for each output after applying defaults, collecting grants and dependencies, and sorting the entries. This example removes resource declarations from the meta file and appends `@custom hello` to the full script.

```ts
monkey({
  entry: 'src/main.ts',
  metaFile: true,
  transformMetadata({ target, entries }) {
    if (target === 'meta') {
      return entries.filter(([key]) => key !== 'resource');
    }
    if (target === 'build') return [...entries, ['custom', 'hello']];
    return entries;
  },
});
```

Each call receives an independent `MetadataEntry[]`. An entry is a tuple of unformatted strings `[key, ...values]`. Keys omit the `@` prefix and may repeat. Examples include `['noframes']`, `['name:zh-CN', '示例']` and `['resource', 'logo', url]`.

| `target` | Output                                                                  |
| -------- | ----------------------------------------------------------------------- |
| `serve`  | Development installer with `devNamePrefix` applied                      |
| `build`  | Full `.user.js` script                                                  |
| `meta`   | Separate metadata file when `metaFile` is enabled                       |
| `local`  | Watch installer written to disk with the local `@require` appended last |

The callback can be synchronous or asynchronous. It must return a `MetadataEntry[]` or a string. The plugin aligns entries in the returned order and adds the comment markers. For a custom string, include both `// ==UserScript==` and `// ==/UserScript==` yourself. Even after editing entries in place, use `return entries`.

Watch rebuilds rerun the callback without reevaluating the Vite configuration. The plugin leaves removed fields out of the output. Keep required grants, dependencies and the local installer's final `@require` intact.

## Grants {#grants}

Omit `userscript.grant` to detect static API references and include required resource grants in builds. The development installer requests all supported grants by default. Use a synchronous callback to add grants to those defaults.

```ts
monkey({
  entry: 'src/main.ts',
  userscript: {
    grant: (grants) => [...grants, 'GM_notification'],
  },
});
```

The callback receives a copy of the default list. Its signature is `(grants: Grant[]) => GrantValue`, where `GrantValue` is `'none' | Grant[]`. It runs once per build, including watch rebuilds. The `.user.js`, `.meta.js` and `.local.user.js` outputs share the result before their individual `transformMetadata` calls. During development, it runs each time the plugin generates the installer.

You can also set either value directly. The same output rules apply to callback results and direct values.

- An array supplies the final list. The plugin removes duplicates and sorts the grants. Use `grants.filter(...)` to remove detected grants. Both explicit arrays and callback results must keep the grants the plugin needs to load resources, or the build fails. When no resource grants are required, an empty array emits no `@grant` entries.
- `'none'` emits `@grant none`. Builds fail if the plugin detects APIs that need grants. Use `grant: (grants) => grants.length ? grants : 'none'` to emit `none` only when the list is empty.

Dynamic access such as `GM[key]` or `userWindow[key]` fails automatic detection. Add the missing grants in the synchronous callback or provide a complete array.

Reinstall the development script after changing its grants. There is no separate `dev.grant` option. You cannot set `grant` through `$extra`.

## Local watch builds

Running `pnpm exec vite build --watch` automatically generates a local installer beside the complete userscript, without an additional plugin option. For example, `example.user.js` produces `example.local.user.js`. The installer retains the current build's metadata, grants, `@require` entries and `@resource` entries, then adds the complete output's absolute file URL last:

```js
// @require file:///C:/project/dist/example.user.js
```

Allow the userscript manager to access file URLs in Chrome/Edge's extension settings, then install `example.local.user.js`. Run `pnpm exec vite preview` in another terminal and select the installer from the list, or import the file through the manager. [Tampermonkey documents this local-file development workflow](https://www.tampermonkey.net/faq.php#Q402).

After a source edit, watch updates the complete output. Reload the target page so a manager supporting local `@require` can read the new code. This workflow does not provide HMR. Reinstall the generated installer when grants, match rules or dependency resource declarations change. Moving the project or output directory also requires reinstalling because the reference is absolute.

The installer is emitted only when a watch build writes files and uses the same name and namespace as the complete userscript. The complete userscript and `.meta.js` receive no local reference, and ordinary `vite build` does not generate the installer. File locations follow `scriptFile`, Vite's `build.outDir` and output directory overrides.

## Dependencies and assets

`externalGlobals` maps import names to `GlobalDependency` objects: `{ global, url }`. global is an identifier or dotted path. url accepts a string, an async URL resolver, or an array of either. Arrays produce ordered @require URLs; `url: []` allows manual userscript.require. Resolvers receive `{ name, version, importName, resolveName }`.

`externalResources` maps import names to `ResourceDependency` objects: `{ url, loader?, name? }`. The loader is `'css' | 'json' | 'raw' | 'url'`; an explicit value takes precedence. When omitted, it is inferred from `?url` or `?raw` in the import name. Imports with neither query or with both require an explicit loader; file extensions do not determine the loader. URL resource MIME types are inferred from the final resource URL's file path, then the resolved package path or import path, falling back to `application/octet-stream`. For custom processing, import the resource with `raw` or `url` and handle it in application code. Dynamic imports resolve a namespace with a default export and reuse a cached promise.

`externalImports` maps each import name to an `ImportDependency` object with the shape `{ url, resource? }`. Set `url` to an absolute HTTP(S) URL or a synchronous or asynchronous resolver that receives `{ name, version, importName, resolveName }`. During builds, static imports, re-exports and dynamic imports are mapped to remote ESM URLs. Static dependencies load before their importing module executes, retaining live bindings; dependencies used only by a lazy chunk are not requested at script startup. Dynamic imports stay native. Only string literals and template literals without expressions are matched. Development uses local dependencies. By default, remote modules load on demand through the browser, without a global name, `@require`, `@resource` or extra GM grants. Local dynamic imports still use the internal module registry, and Worker imports support the same mappings.

```ts
monkey({
  entry: 'src/main.ts',
  externalImports: {
    vue: { url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }) },
  },
});
// src/main.ts: static and dynamic forms both use the configured URL
import { createApp } from 'vue';
const vue = await import('vue');
```

The target must be browser-ready ESM, including its dependencies. These URLs are not bundled or rewritten by the plugin, and browser CORS/CSP restrictions apply. A literal URL does not require an installed package; URL functions receive the resolved local package context.

For a self-contained single-file ESM build, explicitly opt into userscript-manager resource caching:

```ts
externalImports: {
  vue: {
    url: npmCdn.jsdelivr({ path: 'dist/vue.esm-browser.prod.js' }),
    resource: true,
  },
},
```

Omit `resource` or set it to `false` to import directly from the remote URL. With `resource: true`, the plugin emits `@resource`. The manager fetches the file during installation or updates, and runtime imports execute the cached source as a JavaScript Blob module. Dynamic imports still defer module execution, but the file download is no longer deferred until the call. A resource shares its loading promise and module instance within each execution context. Unused configurations emit no resource metadata.

Main scripts require `GM_getResourceText`. Workers read bytes over the existing private resource channel, requiring `GM_getResourceURL` in the parent, and create the module Blob inside the Worker. Required grants are detected automatically; explicit `userscript.grant` lists must include them, and `grant: 'none'` is incompatible. Development still uses local packages.

This mode does not fetch or rewrite remote module contents during builds. Use self-contained ESM without relative module imports or assumptions about the original CDN location for resources; `import.meta.url` becomes a Blob URL. Browser CSP and userscript-manager restrictions still apply.

All three options are top-level fields; an import name cannot appear in more than one map. These settings apply to builds, including `build --watch`; development uses local dependencies. The former `dependencies` option and `Dependency` union type have been removed.

Each `npmCdn` method accepts only optional `{ path }` options and always returns a `DependencyUrlResolver`. Empty options and no-argument calls are supported. Set the dependency object's `url` field to the resolver. Configure `global`, `loader` or `resource` on the corresponding dependency object. Imports and resources accept one URL. Globals accept one or an array. Select a CDN through `jsdelivr`, `unpkg`, `jsdelivrFastly`, `cdnjs` or `npmmirror`; the `npmCdn` object itself is not callable. For cdnjs, `path` refers to a file in its library/version directory, which may differ from the npm package layout; see [CDN configuration](./cdn-and-minification).

Omitting `path` uses Vite's `createIdResolver` during the build, following the current environment's aliases, export conditions and `mainFields`. An explicit `path` is relative to the npm package root and does not require an exported or locally installed file. Submodule imports use the root package name and installed version; aliases use the target npm package's identity. Local application files cannot be mapped to npm CDN URLs. See [CDN resolution](./cdn-and-minification) for details.

`assetPublicPath: 'https://example.com/releases/v1/'` emits images, fonts, WASM and Worker module chunks as @resource entries. The directory URL must be absolute HTTP(S), without credentials, query or fragment. Upload assets before distribution. Explicit asset ?inline and ?raw retain their semantics.

Resource mode defaults to `[name]-[hash][extname]`, placing assets beside the userscript. Set `assetPublicPath` to a GitHub Release download directory such as `https://github.com/OWNER/REPO/releases/download/v1.0.0/`, then upload the script and assets individually. An explicit `build.rolldownOptions.output.assetFileNames` takes precedence, including string and function values. Custom subdirectories require matching hosting paths.

Automatically generated `@resource` names use these prefixes:

| Source                                  | Name                      | Example                    |
| --------------------------------------- | ------------------------- | -------------------------- |
| `externalResources`                     | `resource:<import name>`  | `resource:normalize.css`   |
| `externalImports` with `resource: true` | `import:<import name>`    | `import:vue`               |
| Emitted assets, including Worker chunks | `asset:<output filename>` | `asset:worker-AbCd1234.js` |

Import names retain scopes and subpaths, such as `import:@vue/runtime-dom`. Different import names pointing to the same URL produce separate resources and, for resource imports, separate module instances. Repeated imports of the same name share an instance within each execution context. Prefixes do not change output filenames or resource URLs. Explicit `externalResources.name` values and `userscript.resource` keys remain unchanged; to retain an older resource name used by handwritten GM API calls, set `name` explicitly.

## Module output {#module-output}

Main-script JavaScript splitting retains Vite's default behavior. A single chunk with no exports or internal dynamic imports can use a direct function wrapper when its static imports all map to configured globals or native HTTP(S) URLs. Static remote imports and actual top-level await use an async wrapper; dynamic remote imports alone do not require one. Other graphs use the internal module registry. Neither path runs a second bundle build.

Synchronous main-script graphs start in the current call stack. Shared asynchronous dependencies are awaited by their importers while independent branches can run. The internal registry has a known limitation: an external importer of a completed member of an asynchronous cycle may run before the whole cycle finishes, and may miss its failure. This affects main scripts and Workers using the registry; native ESM Workers use the browser's module semantics. The runtime operates on emitted chunks; it cannot restore module boundaries already merged by Vite.

Remaining `import.meta` expressions in main scripts and registry-based Workers cause a production build error. Use static asset imports or `new URL('./asset', import.meta.url)` that Vite can resolve at build time. Native ESM Workers retain `import.meta`; their `import.meta.url` refers to the runtime Blob module, not the original source or hosted file. `import.meta.env` follows Vite's build-time replacements.

## Workers

Dedicated Workers support these production entry forms:

```ts
import TaskWorker from './worker.ts?worker';
import InlineTaskWorker from './worker.ts?worker&inline';

const worker = new TaskWorker({ name: 'task' });
const inlineWorker = new InlineTaskWorker();
const urlWorker = new Worker(new URL('./worker.ts', import.meta.url), {
  type: 'module',
});
```

Production Workers have two execution paths, independent of whether their code is embedded or distributed through `@resource`:

- **Native ESM**: a single JavaScript chunk whose dependencies can be loaded natively runs in a Module Worker. HTTP(S) external modules, configured cached ESM and resource assets are supported. Exports, live bindings, top-level await, `import.meta` and dynamic imports of runtime URLs retain native semantics. The single-chunk function wrapper has been removed, and the entry's default export is not invoked.
- **Internal module registry**: multi-chunk graphs use a Classic Worker bootstrap with an isolated registry per instance. All chunks are read at startup, while local dynamic imports defer execution and cache results. Cycles and live bindings remain linked across chunks.

Static cached ESM dependencies are prepared before entry execution; dependencies imported only dynamically are read on demand. Static and dynamic imports of the same dependency share a module instance. The build includes the registry, resource ESM importer and asset lookup code only when needed, without exposing helpers on the Worker global object. A simple main script also receives the Worker creation helper directly, without adding a registry solely for Worker support.

Explicit `?worker&inline` imports retain a fast path for self-contained single chunks that qualify for Vite's native inline wrapper, without adding a registry or resource bridge. This path provides no extra startup message buffering, so code that installs listeners after asynchronous initialization must coordinate when messages are sent. Other Workers use the plugin's startup bridge to load native ESM or registry modules. The plugin owns the intermediate Worker format, so `worker.format` does not select the runtime format. Vite's Worker plugins and output naming options remain available.

| Asset mode         | Worker code                                           | Worker images, fonts and WASM                                     |
| ------------------ | ----------------------------------------------------- | ----------------------------------------------------------------- |
| `inline` (default) | Entire module graph embedded in the userscript        | Embedded resources                                                |
| `resource`         | Module chunks emitted as `@resource`, read at startup | Emitted as `@resource`, prepared before the Worker entry executes |

`?worker&inline` always embeds the Worker module graph; its internal assets still follow `assetPublicPath`. A single output script with embedded assets therefore uses the default `inline` mode. In resource mode, upload all emitted chunks and assets alongside the userscript. Worker output names can be customized through `worker.rolldownOptions.output`; converted modules retain Vite's filenames, including directories, hashes and extensions. Default resource output is flat.

The parent userscript reads resource bytes with `GM_getResourceURL` and sends them through a private `MessageChannel` for each Worker. The Worker creates its own Blob URLs, so it does not need access to GM APIs or Blob URLs created in the userscript sandbox. Static resource imports, `?url`, `new URL('./asset', import.meta.url)` and WASM `?init` can use these local URLs. Resource mode requires `GM_getResourceURL`; include that grant when using explicit permissions.

For Workers using the adapter, messages sent immediately after construction are queued until the entry is ready. Initialization failures dispatch a Worker `error` event; later dynamic-import failures reject the import promise. Missing modules/resources do not fall back to network requests. Call `terminate()` when finished to release the Worker and its bridge.

Production `SharedWorker`, `?worker&url` and nested Workers are currently rejected. The asset bridge does not expose general GM APIs inside Workers. Development continues to use Vite's module server; the module registry is a production implementation. Browser CSP and userscript-manager restrictions still apply to Worker and Blob creation.

## CSS and runtime

Production builds use `GM_addStyle` by default. If it is unavailable at runtime, the userscript appends a `<style>` element to `document.head` or `document.documentElement`. Set `cssInject` to replace this behavior for regular CSS imports, CSS Modules and external resources with `loader: 'css'`. Vite still handles regular CSS imports during development.

`cssInject` receives the CSS text. Use an arrow function or a `function` expression. Method shorthand such as `cssInject(css) { … }` raises a configuration error. The plugin embeds the function source in the userscript, which runs in the browser. The function cannot capture local variables or imports from the configuration file. This example uses the DOM and requires no `GM_addStyle` grant.

```ts
monkey({
  entry: 'src/main.ts',
  cssInject: (css) => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).append(style);
  },
});
```

To include a build-time value, embed it with `JSON.stringify` in a string containing a callable JavaScript expression.

```ts
const layer = 'my-script';
monkey({
  entry: 'src/main.ts',
  cssInject: `css => GM_addStyle(${JSON.stringify('@layer ' + layer + ' {')} + css + '}')`,
});
```

For manual injection, `?inline` exports CSS text and `?style` exports a factory that returns a new `HTMLStyleElement` each time you call `createStyle()`. Both bypass `cssInject`. During development, factory-created elements share HMR updates. Native `cloneNode()` copies do not.

Import APIs from `$`; declarations, manager-specific types and auto-import presets are covered in [GM API](./gm-api). Development uses Vite's regular module server; bundled dev is unsupported. Missing bridges and protocol/project mismatches throw errors without falling back to the page window.

Use Vite `server.open` to open the development installation page automatically, for example `defineConfig({ server: { open: true }, plugins: [monkey({ entry: "src/main.ts" })] })`.

With `server.open` enabled, the plugin compares the rendered development metadata before and after a Vite config restart. It reopens the installation page only if the final userscript header changed. Confirm the installation in your userscript manager. If `server.open` is a string, Vite reopens that address.

The comparison runs the `userscript.grant` and `transformMetadata` callbacks in addition to their usual calls when serving the installer. Ordinary source HMR skips this check. Use `preview.open` to open the production installation page.

During development, local CSS `url()` resources are embedded as Data URLs after Vite compiles CSS. Both PostCSS and Lightning CSS are supported, including CSS Modules, `?inline` and `?style`. The plugin preserves your PostCSS configuration and does not set `server.origin`; CSS resources do not require separate requests to a fixed development port. Resource changes participate in HMR. Production assets still follow `assetPublicPath`.
