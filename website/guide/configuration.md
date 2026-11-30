# Configuration

Version 9 rejects unknown options without legacy aliases. Vite owns ports, HMR, target, minify and outDir.

```ts
import monkey, { npmCdn } from 'vite-plugin-monkey';
monkey({
  entry: 'src/main.ts',
  userscript: { name: 'Example', match: ['https://songe.li/*'] },
  dev: { namePrefix: '[dev] ' },
  output: { script: 'example.user.js', meta: true },
  externalGlobals: {
    vue: npmCdn.jsdelivr({
      global: 'Vue',
      path: 'dist/vue.global.prod.js',
    }),
  },
  externalResources: {
    'normalize.css': npmCdn.jsdelivr({ loader: 'css' }),
  },
  css: { inject: 'auto' },
});
```

| Option            | Contract                                                  |
| ----------------- | --------------------------------------------------------- |
| entry             | Required file relative to Vite root                       |
| userscript        | Metadata object; grant is optional, none or a grant array |
| dev.namePrefix    | '[dev] ' by default; empty string disables it             |
| output.script     | Package name plus .user.js; scoped names use hyphens      |
| output.meta       | Omitted/false, true for inferred .meta.js, or a filename  |
| assets            | Omit publicPath to inline; set publicPath for resources   |
| externalGlobals   | Production-only global libraries loaded with @require     |
| externalResources | Production-only resources loaded with @resource           |
| css.inject        | auto (default), gm, dom or false                          |

Output paths must remain inside outDir. Metadata alignment is internal. Public option objects have named exported types.

Development entry URLs preserve spaces, Unicode and `%` in file paths. Entries outside Vite root use `/@fs/` and remain subject to `server.fs.allow`. Vite's module loader currently does not support `#` in source filenames, even when the URL encodes it as `%23`.

## Metadata and permissions

userscript accepts an object only. Compute dynamic or asynchronous metadata in the outer Vite defineConfig function. Package metadata still supplies defaults, and script and meta share the same values. Source watch rebuilds reset collected build state without reevaluating configuration. $extra adds custom fields but cannot set grant.

```ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig(({ command, mode }) => ({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        description: command === 'serve' ? 'Development' : mode,
        match: ['https://songe.li/*'],
      },
    }),
  ],
}));
```

Automatic detection supports static API references, not full data-flow analysis. For dynamic access or untraceable aliases, set userscript.grant to a complete array, including resource and CSS requirements. Arrays accept supported API names only.

Configure only userscript.grant: omit it for production detection and all supported development grants; use 'none' for @grant none, or an array for the exact list in both environments. An empty array emits no grant. Production rejects required APIs with 'none'. There is no permissions or dev.grant override. Reinstall the development script after changing explicit grants.

## Local watch builds

Running `pnpm exec vite build --watch` automatically generates a local installer beside the complete userscript, without an additional plugin option. For example, `example.user.js` produces `example.local.user.js`. The installer retains the current build's metadata, grants, `@require` entries and `@resource` entries, then adds the complete output's absolute file URL last:

```js
// @require file:///C:/project/dist/example.user.js
```

Allow the userscript manager to access file URLs in Chrome/Edge's extension settings, then install `example.local.user.js`. Run `pnpm exec vite preview` in another terminal and select the installer from the list, or import the file through the manager. [Tampermonkey documents this local-file development workflow](https://www.tampermonkey.net/faq.php#Q402).

After a source edit, watch updates the complete output. Reload the target page so a manager supporting local `@require` can read the new code. This workflow does not provide HMR. Reinstall the generated installer when grants, match rules or dependency resource declarations change. Moving the project or output directory also requires reinstalling because the reference is absolute.

The installer is emitted only when a watch build writes files and uses the same name and namespace as the complete userscript. The complete userscript and `.meta.js` receive no local reference, and ordinary `vite build` does not generate the installer. File locations follow `output.script`, Vite's `build.outDir` and output directory overrides.

## Dependencies and assets

`externalGlobals` maps import names to `GlobalDependency` objects: `{ global, urls }`. global is an identifier or dotted path. urls are ordered @require URLs; an empty array allows manual userscript.require. URLs can be strings or async functions receiving `{ name, version, importName, resolveName }`.

`externalResources` maps import names to `ResourceDependency` objects: `{ loader, url, name? }`. The required loader is `'css' | 'json' | 'raw' | 'url'`; it determines how the resource is loaded regardless of its extension or query suffix. For custom processing, import the resource with `raw` or `url` and handle it in application code. Dynamic imports resolve a namespace with a default export and reuse a cached promise.

Both options are top-level fields with independent types; no `type` discriminator is needed. An import name cannot appear in both maps. These settings apply only to production builds; development uses local dependencies. The former `dependencies` option and `Dependency` union type have been removed.

Use `npmCdn.jsdelivr({ global: 'Vue', path: 'dist/vue.global.prod.js' })` in `externalGlobals`, and `npmCdn.jsdelivr({ loader: 'css' })` in `externalResources`. The helper returns the corresponding complete configuration. Its options require exactly one of `global` and `loader`; missing or conflicting choices fail both type checking and runtime validation. `loader` accepts the four built-in names above. `npmCdn` is an object: select a CDN with its `jsdelivr`, `unpkg`, `jsdelivrFastly`, `cdnjs` or `npmmirror` method. All methods accept the same options, without a `provider` field; there is no default call. For cdnjs, `path` refers to a file in its library/version directory, which may differ from the npm package layout; see [CDN configuration](./cdn-and-minification).

Omitting `path` uses Vite's `createIdResolver` during the build, following the current environment's aliases, export conditions and `mainFields`. An explicit `path` is relative to the npm package root and does not require an exported or locally installed file. Submodule imports use the root package name and installed version; aliases use the target npm package's identity. Local application files cannot be mapped to npm CDN URLs. See [CDN resolution](./cdn-and-minification) for details.

`assets: { publicPath: 'https://example.com/releases/v1/' }` emits images, fonts, WASM and Worker module chunks as @resource entries. The directory URL must be absolute HTTP(S), without credentials, query or fragment. Upload assets before distribution. Explicit asset ?inline and ?raw retain their semantics.

Resource mode defaults to `[name]-[hash][extname]`, placing assets beside the userscript. Set `publicPath` to a GitHub Release download directory such as `https://github.com/OWNER/REPO/releases/download/v1.0.0/`, then upload the script and assets individually. An explicit `build.rolldownOptions.output.assetFileNames` takes precedence, including string and function values. Custom subdirectories require matching hosting paths.

## Module output {#module-output}

Main-script JavaScript splitting retains Vite's default behavior. A single chunk with no exports or dynamic imports can use a direct function wrapper when its static imports all map to configured globals; actual top-level await uses an async wrapper. Other graphs use the internal module registry. Neither path runs a second bundle build.

Synchronous main-script graphs start in the current call stack. Shared asynchronous dependencies are awaited by their importers while independent branches can run. A known limitation remains: an external importer of a completed member of an asynchronous cycle may run before the whole cycle finishes, and may miss its failure. This affects both main scripts and Workers. The runtime operates on emitted chunks; it cannot restore module boundaries already merged by Vite.

Remaining `import.meta` expressions cause a production build error. Use static asset imports or `new URL('./asset', import.meta.url)` that Vite can resolve at build time. `import.meta.env` follows Vite's build-time replacements.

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

Explicit `?worker&inline` imports retain Vite's native Module Worker wrapper when the Vite output has one JavaScript chunk, no remaining module imports and all assets embedded. This path adds no registry or resource bridge. Top-level await and `import.meta` retain native semantics; no extra startup message buffering is provided, so code that installs listeners after asynchronous initialization must coordinate when messages are sent.

Other Workers use the plugin's adapter. Write their code as ESM, including static imports, dynamic imports and top-level await. Production builds run it as a Classic Worker with an isolated internal module registry. All chunks are read at startup and registered through one local function; registration and asset lookup do not add Worker globals. Dynamic imports retain deferred execution and module caching; cycles and live bindings are linked across chunks. The plugin owns the intermediate Worker format, so `worker.format` does not select the runtime format. Vite's Worker plugins and output naming options remain available.

| Asset mode         | Worker code                                           | Worker images, fonts and WASM                                     |
| ------------------ | ----------------------------------------------------- | ----------------------------------------------------------------- |
| `inline` (default) | Entire module graph embedded in the userscript        | Embedded resources                                                |
| `resource`         | Module chunks emitted as `@resource`, read at startup | Emitted as `@resource`, prepared before the Worker entry executes |

`?worker&inline` always embeds the Worker module graph; its internal assets still follow `assets.publicPath`. A single output script with embedded assets therefore uses the default `inline` mode. In resource mode, upload all emitted chunks and assets alongside the userscript. Worker output names can be customized through `worker.rolldownOptions.output`; converted modules retain Vite's filenames, including directories, hashes and extensions. Default resource output is flat.

The parent userscript reads resource bytes with `GM_getResourceURL` and sends them through a private `MessageChannel` for each Worker. The Worker creates its own Blob URLs, so it does not need access to GM APIs or Blob URLs created in the userscript sandbox. Static resource imports, `?url`, `new URL('./asset', import.meta.url)` and WASM `?init` can use these local URLs. Resource mode requires `GM_getResourceURL`; include that grant when using explicit permissions.

For Workers using the adapter, messages sent immediately after construction are queued until the entry is ready. Initialization failures dispatch a Worker `error` event; later dynamic-import failures reject the import promise. Missing modules/resources do not fall back to network requests. Call `terminate()` when finished to release the Worker and its bridge.

Production `SharedWorker`, `?worker&url` and nested Workers are currently rejected. The asset bridge does not expose general GM APIs inside Workers. Development continues to use Vite's module server; the module registry is a production implementation. Browser CSP and userscript-manager restrictions still apply to Worker and Blob creation.

## CSS and runtime

css.inject auto prefers GM_addStyle and falls back to DOM; gm requires GM_addStyle, dom creates a style element, false disables injection. ?style exports a factory: call createStyle() to obtain a new HTMLStyleElement for manual insertion. During development, factory-created elements share HMR updates; native cloneNode() copies do not. Use ?inline for custom injection.

Import APIs from `$`; declarations, manager-specific types and auto-import presets are covered in [GM API](./gm-api). Development uses Vite's regular module server; bundled dev is unsupported. Missing bridges and protocol/project mismatches throw errors without falling back to the page window.

Use Vite `server.open` to open the development installation page automatically, for example `defineConfig({ server: { open: true }, plugins: [monkey({ entry: "src/main.ts" })] })`.

Use `preview.open` to open the production installation page. The plugin does not reopen the browser when metadata changes; reinstall the development script when its metadata needs updating.

During development, local CSS `url()` resources are embedded as Data URLs after Vite compiles CSS. Both PostCSS and Lightning CSS are supported, including CSS Modules, `?inline` and `?style`. The plugin preserves your PostCSS configuration and does not set `server.origin`; CSS resources do not require separate requests to a fixed development port. Resource changes participate in HMR. Production assets still follow `assets.publicPath`.
