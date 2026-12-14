# Migrate from 8.x to 9.x

Remove the `server` and `build` groups from `monkey()`. Keep Vite options in `defineConfig`.

## Plugin options {#options}

| 8.x | 9.x |
| --- | --- |
| `server.open` | Move to Vite’s `server.open` |
| `server.prefix` | `devNamePrefix`. Use `''` to disable |
| `server.mountGmApi` | Remove. Use [`autoImportGmApi`](./configuration#auto-import) for auto-imports |
| `build.autoGrant` | Omit [`userscript.grant`](./configuration#grants) for detection. Use a callback to add grants or an array to replace them |
| `build.fileName` | `scriptFile`, strings only |
| `build.metaFileName` | `metaFile` |
| `build.assetsBaseUrl` | `assetPublicPath` |
| `build.externalGlobals` | `externalGlobals` with `{ global, url }` values |
| `build.externalResource` | `externalResources` with `{ url, loader?, name? }` values |
| `build.cssSideEffects` | `cssInject` |
| `generate`, `align`, `format.align` | [`transformMetadata({ target, entries })`](./configuration#transform-metadata) |
| `styleImport` | Remove. `?style` now returns a factory. Call [`createStyle()`](./configuration#shadow-dom) |
| `clientAlias` | Remove. Import GM APIs from [`$`](./configuration#gm-api) |

Remove bundled development settings. Move custom resource loader logic into the script.

## Updated configuration {#configuration}

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey, { npmCdn } from 'vite-plugin-monkey';

export default defineConfig({
  server: { open: true },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        match: ['https://example.org/*'],
        grant: (grants) => [...grants, 'GM_notification'],
      },
      scriptFile: 'example.user.js',
      metaFile: true,
      externalGlobals: {
        vue: {
          global: 'Vue',
          url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
        },
      },
    }),
  ],
});
```

## Exports and types {#exports}

| 8.x | 9.x |
| --- | --- |
| `MonkeyOption` | `MonkeyOptions` |
| `util.dataUrl(code, ...args)` | `scriptDataUrl(code, ...args)` |
| `util.unimportPreset`, `util.unimportPresets.*` | `gmAutoImportPreset()` |
| `cdn.jsdelivr(global, path)` | `{ global, url: npmCdn.jsdelivr({ path }) }` |
| `monkeyWindow` | `userWindow` |
| `MonkeyWindow` | `UserWindow` |

JSON responses from `GM_xmlhttpRequest` default to `unknown`. Pass the JSON type as the third type argument.

```ts
// src/main.ts
import { GM_xmlhttpRequest } from '$';

GM_xmlhttpRequest<'json', undefined, { answer: number }>({
  url: 'https://example.org/data.json',
  responseType: 'json',
  onload(event) {
    console.log(event.response.answer);
  },
});
```
