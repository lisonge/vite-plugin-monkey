# What's Changed

## v9.0.0

Upgrading from 8.x? See the migration guide in [English](https://github.com/lisonge/vite-plugin-monkey/blob/v9.0.0/website/guide/migration-v9.md) or [中文](https://github.com/lisonge/vite-plugin-monkey/blob/v9.0.0/website/zh/guide/migration-v9.md).

### Breaking changes

- Use Vite `^8.3.0`. Move `server.open` to Vite and move plugin options out of the `server` and `build` groups. For example, `build.fileName` becomes `scriptFile` and `build.metaFileName` becomes `metaFile`.
- Import GM APIs from `$`. Rename `monkeyWindow` to `userWindow` and `MonkeyOption` to `MonkeyOptions`. JSON responses from `GM_xmlhttpRequest` now default to `unknown`.
- Omit `userscript.grant` for automatic detection. Use a callback to adjust detected grants or an array to replace them. Dynamic GM lookups need explicit grants.
- Use `externalGlobals` entries with `{ name, url }` and `externalResources` entries with `{ url, loader?, name? }`. Replace `cdn` helpers with `npmCdn`.
- Replace `build.cssSideEffects` with `cssInject`. Imports with `?style` now return a factory. Call it to create a style element.
- Replace metadata formatting hooks with `transformMetadata`, which can customize each generated header separately.

### Build and development

- Rolldown bundles local modules into one chunk for the userscript and one per Worker. Vite handles minification. The plugin no longer needs a second Rollup build or the SystemJS runtime.
- Load external ES modules with `externalImports`. Native imports are the default. Set `resource: 'auto'` to inspect modules for caching or `resource: true` to require caching through `@resource`.
- Use `assetPublicPath` for external assets and `nativeGlobals` to isolate selected APIs from page scripts.
- Enable `autoImportGmApi` to import unbound GM APIs in development and production. Grant detection follows aliases and destructured APIs in the tree-shaken bundle and checks the active CSS injector.
- Watch builds now generate a local installer. Set `localFile` to customize or disable it. The development server can reopen the installer when metadata changes.
- Default CSS injection falls back to the DOM with `@grant none`. Omitting a detected API produces a warning. Omitting a grant required to load a resource fails the build.
