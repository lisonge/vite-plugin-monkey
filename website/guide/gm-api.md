# GM API Usage

```ts
import { GM_getValue, GM_setValue, userWindow, unsafeWindow } from '$';

const value = GM_getValue('count', 0);
GM_setValue('count', value + 1);
```

The `$` module works in development and production. `userWindow` refers to the userscript sandbox; `unsafeWindow` refers to the host page. Load its declaration with `"types": ["vite/client", "vite-plugin-monkey/client"]` in `tsconfig.json`. The plugin resolves imports from `$`. `vite-plugin-monkey/client` is only a type declaration entry, not a runtime module. GM APIs are not mounted onto the page window.

In 9.x, `userWindow` replaces `monkeyWindow`, and the `UserWindow` type replaces `MonkeyWindow`. The old names are no longer exported. Update explicit imports and custom auto-import configurations; `gmAutoImportPreset()` already uses the new name.

Omit [`userscript.grant`](./configuration#grants) for automatic detection in builds and all supported grants in development. For dynamic calls such as `GM[key]`, add missing grants with `grant: (grants) => [...grants, 'GM.getValue']` or supply a complete array. The string `'none'` emits `@grant none`. An empty array emits no `@grant` entries.

## Built-in auto-imports {#auto-import}

Enable `autoImportGmApi` in your Vite configuration to import `GM`, supported `GM_*` names, `userWindow` and `unsafeWindow` from `$` as needed. This works in development and production without an extra plugin. The option defaults to `false`.

```ts
monkey({ entry: 'src/main.ts', autoImportGmApi: true });
```

For TypeScript, set `"types": ["vite/client", "vite-plugin-monkey/global"]` in `tsconfig.json`. Replace `vite-plugin-monkey/client` and remove any references to it in `vite-env.d.ts` to avoid duplicate suggestions for globals and imports from `$`. The standalone `global` entry leaves the page's `Window` interface unchanged.

```ts
// src/main.ts
GM_setValue('count', GM_getValue('count', 0) + 1);
```

Only unbound identifiers trigger imports. Local variables, parameters, existing imports and property accesses are left alone. When migrating from `server.mountGmApi`, change `window.GM_getValue` to `GM_getValue`. You can enable `nativeGlobals` alongside this option as long as the names do not overlap.

## Using unplugin-auto-import

If your project uses `unplugin-auto-import`, leave the built-in option off and call `gmAutoImportPreset()` without arguments. The preset supports the same full set of names as built-in auto-imports and imports them from `$` on demand.

```ts
import AutoImport from 'unplugin-auto-import/vite';
import { gmAutoImportPreset } from 'vite-plugin-monkey';

AutoImport({ imports: [gmAutoImportPreset()] });
```

During development, `$` loads the client that reads APIs from the userscript sandbox bridge. Production resolves `$` to a virtual module referencing the manager's GM globals; unused exports can be removed during bundling. Production Workers cannot import `$`; use messages to request data from the parent userscript.

For library output, keep `$` external so the consuming application's plugin can resolve it. See [Build a Library](./build-library).

## Userscript manager differences

The declarations cover APIs from multiple managers. The plugin does not implement APIs missing from a manager; choose calls supported by your target.

- [Violentmonkey](https://violentmonkey.github.io/api/gm/) supports menu icons, the resource URL isBlobUrl argument, numeric Firefox container IDs, and request upload events and withCredentials.
- [Greasemonkey](https://wiki.greasespot.net/Greasemonkey_Manual:API) uses GM.\*. GM.xmlHttpRequest, GM.registerMenuCommand, GM.openInTab, and GM.notification may return neither a handle nor a Promise. Use request callbacks for cross-manager code instead of assuming abort or then exists.
- GM.info is a discriminated union: narrow scriptHandler to Tampermonkey, Violentmonkey or Greasemonkey before accessing manager-specific fields.

Violentmonkey's userscript['top-level-await'] emits a flag and cannot be combined with unwrap. The plugin still handles top-level await in source code without requiring this flag. Greasy Fork's compatible / incompatible accept a string or array. installURL is also emitted, although [Greasy Fork removes update URLs when distributing scripts](https://greasyfork.org/en/help/meta-keys).

## Types and auto-imports

Use `vite-plugin-monkey/client` for explicit value or type imports from `$`. It declares the complete `$` API, including `GM`, synchronous `GM_*` exports, `userWindow` and `unsafeWindow`. The available runtime APIs still depend on the userscript manager.

Manager differences are expressed through named types imported from `$`:

```ts
import type { TampermonkeyGM, ViolentmonkeyGM, GreasemonkeyGM } from '$';
```

These interfaces describe each manager's methods and return values. Corresponding `TampermonkeyInfo`, `ViolentmonkeyInfo`, `GreasemonkeyInfo` and `*Window` types describe metadata and sandbox objects. `CommonGM` describes shared methods. These types do not change the runtime object or supply missing APIs.
