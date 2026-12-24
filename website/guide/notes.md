# FAQ {#notes}

## How do I fix a CSP error during development? {#csp}

Install and enable [Disable-CSP](https://github.com/lisonge/Disable-CSP#install), then reload the target page to keep using `vite dev` with HMR. Turn off the extension after debugging.

If the site sets CSP with a `<meta>` tag, open DevTools before reloading.

## How do I let Chrome reach the local Vite server? {#local-network-access}

Open **Site settings** on the target HTTPS page, allow [local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access) and reload. Grant access only to trusted sites.

If Chrome lists **Loopback network** separately, allow that permission for `localhost` or `127.0.0.1`.

## How do I fix a WASM loading error? {#wasm}

Check the JavaScript glue code that loads the WASM file. Vite recognizes either of these static references.

```ts
import wasmUrl from './example.wasm?url';
```

```ts
const wasmUrl = new URL('./example.wasm', import.meta.url).href;
```

The plugin inlines WASM in `.user.js` by default. For large files, use [`assetPublicPath`](./configuration#worker) to publish them separately.

### Pass the WASM URL to the loader {#wasm-url}

If the glue code builds a path at runtime with an expression like `fetch(scriptDirectory + 'example.wasm')`, Vite may miss the file during the build. If the dependency accepts a custom URL, import the WASM file with `?url` and pass the URL to the loader.

For example, this Emscripten module supports [`locateFile`](https://emscripten.org/docs/api_reference/module.html#Module.locateFile). The callback overrides the URL for `example.wasm` and keeps the default path for other files.

```ts
import createModule from './example.js';
import wasmUrl from './example.wasm?url';

const instance = await createModule({
  locateFile(path: string, prefix: string) {
    if (path === 'example.wasm') return wasmUrl;
    return prefix + path;
  },
});
```

### Adapt the glue code with a Vite plugin {#wasm-glue}

If the build reports `Unresolved import.meta` even when Vite finds the WASM file, check where else the glue code reads `import.meta.url`. A bundled userscript has no stable ES module URL from which to derive the script directory.

For example, `logic-solver-plus` in [#261](https://github.com/lisonge/vite-plugin-monkey/issues/261) already references its WASM file with `new URL('minisat_static.wasm', import.meta.url)`. It also reads the module URL to determine the script directory and uses it in a Node.js branch. Changing the WASM loader alone leaves those references in place.

Add this plugin before `monkey()` to disable the Node.js branch and remove the direct read of the script URL in browser builds. It keeps the static WASM reference intact.

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  plugins: [
    {
      name: 'logic-solver-web',
      enforce: 'pre',
      apply: 'build',
      transform(code, id) {
        if (!/\/logic-solver-plus\/(?:mjs\/)?minisat_static$/.test(id)) return;

        return code
          .replace(
            /var ENVIRONMENT_IS_NODE = [^\n]+;/,
            'const ENVIRONMENT_IS_NODE = false;',
          )
          .replace(
            /var (_scriptName|_scriptDir) = import\.meta\.url;/,
            "var $1 = '';",
          );
      },
    },
    monkey({ entry: 'src/main.ts' }),
  ],
});
```

This example was tested with `logic-solver-plus` 0.2.2 and 0.3.1. The regular expressions match the code those versions generate. Check the glue code before upgrading the dependency or adapting the example to another module.

## Why can’t Element Plus find Vue when mixing IIFE and UMD scripts? {#mixed-iife-and-umd-at-require}

In [`externalGlobals`](./configuration#cdn), set Vue’s `after` option to run `globalThis.Vue = Vue` after Vue loads and before Element Plus loads.

Vue’s IIFE build can declare `var Vue` in the userscript’s local scope. The Element Plus UMD build reads `globalThis.Vue` and can fail with `Cannot read properties of undefined (reading 'defineComponent')` if it is missing.

```ts
// vite.config.ts
import monkey, { npmCdn } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: npmCdn.jsdelivr({
      name: 'Vue',
      path: 'dist/vue.global.prod.js',
      after: 'globalThis.Vue = Vue;',
    }),
    'element-plus': npmCdn.jsdelivr({
      name: 'ElementPlus',
      path: 'dist/index.full.min.js',
    }),
  },
});
```

If the Vue `@require` entry is missing from `.user.js`, check that your code imports `vue`.

If the UMD file reads `window.Vue`, set `after: 'window.Vue = Vue;'`. See [#5](https://github.com/lisonge/vite-plugin-monkey/issues/5).

For a manual `url` array, use `scriptDataUrl(fn, ...args)` to pass JSON values or top-level `undefined`. The function cannot capture variables from the config.

## Where should `monkey()` go in the plugin list? {#work-with-other-plugins}

Place `monkey()` after plugins that need to modify Vite’s output chunks.

## How do I include polyfills from @vitejs/plugin-legacy? {#polyfill}

Set `renderLegacyChunks: false` and `modernPolyfills: true` to run polyfills before the userscript entry.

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
