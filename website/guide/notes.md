# FAQ {#notes}

## How do I fix a CSP error during development? {#csp}

Install and enable [Disable-CSP](https://github.com/lisonge/Disable-CSP#install), then reload the target page to keep using `vite dev` with HMR. Turn off the extension after debugging.

If the site sets CSP with a `<meta>` tag, open DevTools before reloading.

## How do I let Chrome reach the local Vite server? {#local-network-access}

Open **Site settings** on the target HTTPS page, allow [local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access) and reload. Grant access only to trusted sites.

If Chrome lists **Loopback network** separately, allow that permission for `localhost` or `127.0.0.1`.

## Why can’t Element Plus find Vue when mixing IIFE and UMD scripts? {#mixed-iife-and-umd-at-require}

In [`externalGlobals`](./configuration#cdn), use `scriptDataUrl` to run `globalThis.Vue = Vue` after Vue loads and before Element Plus loads.

Vue’s IIFE build can declare `var Vue` in the userscript’s local scope. The Element Plus UMD build reads `globalThis.Vue` and can fail with `Cannot read properties of undefined (reading 'defineComponent')` if it is missing.

```ts
// vite.config.ts
import monkey, { npmCdn, scriptDataUrl } from 'vite-plugin-monkey';

monkey({
  entry: 'src/main.ts',
  externalGlobals: {
    vue: {
      global: 'Vue',
      url: [
        npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
        scriptDataUrl(';globalThis.Vue = Vue;'),
      ],
    },
    'element-plus': {
      global: 'ElementPlus',
      url: npmCdn.jsdelivr({ path: 'dist/index.full.min.js' }),
    },
  },
});
```

If the Vue `@require` entry is missing from `.user.js`, check that your code imports `vue`.

If the UMD file reads `window.Vue`, use `scriptDataUrl(';window.Vue = Vue;')` instead. See [#5](https://github.com/lisonge/vite-plugin-monkey/issues/5).

`scriptDataUrl(fn, ...args)` accepts JSON values and top-level `undefined`. The function cannot capture variables from the config.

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
