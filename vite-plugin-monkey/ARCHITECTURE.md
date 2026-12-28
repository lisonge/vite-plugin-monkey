# Architecture

The next major version intentionally rejects legacy configuration. The public
contract is exported by `src/node/types.ts`; configuration reference and migration
mapping live in `website/guide/configuration.md` and `website/guide/migration-v9.md`,
with Chinese translations under `website/zh/guide/`.

## Ownership

- `config/resolve.ts` validates, clones and freezes configuration. The plugin
  shares the normalized configuration for one Vite configuration cycle.
  `config/context.ts` creates fresh collectors for each output using `build/state.ts`.
- `ast/` identifies scopes, variable references and imports for permission
  detection, automatic imports and module transformations. `ast/names.ts`
  allocates generated bindings using exact identifiers and decimal suffixes.
- `metadata/` owns the field schema, normalization and comment serialization.
- `permissions/` detects GM APIs and checks the final grants for resource loading.
- `dependencies/resolve.ts` resolves URLs for globals, resources and external
  imports. `global-modules.ts` collects bindings and require URLs together.
  `resources-plugin.ts` stores resource details on virtual modules so watch
  rebuilds can reuse cached modules. Only modules retained in the output
  contribute resources and grants.
- `assets/` registers resource URLs and required grants. `runtime/helpers.ts`
  builds the optional `_rt` argument in a strict arrow IIFE that owns
  CSS state and the shared Blob URL function. External globals use separate
  entry parameters and share `_rt.esm` when they need namespace conversion.
- `native-globals/` injects imports into user modules and dependencies. Vite
  bundles the provider alongside the entry and drops unused iframe reads.
- `modules/transform.ts` analyzes the main ESM entry, detects top-level await and
  uses Vite's `moduleRunnerTransform` to rewrite imported references. Dynamic
  imports of configured globals share namespace bindings with static imports.
  `modules/names.ts` protects user spellings of Vite's helper prefix.
  `globals.ts` supplies getter-based namespace adapters. `wrap.ts` binds the
  runtime helpers and external globals to the userscript wrapper.
- `workers/` collects one ESM entry and its assets per Worker build.
  `worker-plugin.ts` connects Vite hooks. `finalize.ts` finds referenced Workers,
  rewrites constructors and cleans up outputs. `compile.ts` prepares the entry
  and resource bindings. `runtime.ts` resolves resources and launches native module Workers.
- `build/` prepares the entry, CSS and Workers, collects grants, wraps the
  script and emits userscript artifacts.
  `vite/build/` connects these stages to Vite and handles source CSS transforms.
  Resource collection runs on each output so watch rebuilds drop unused grants
  and resources. Extracted CSS runs before the entry body. Vite's legacy
  polyfill entry runs in its own wrapper before the userscript.
- `dev/` owns bridge configuration, installation/entry script generation and HTTP
  routes; `vite/dev/server.ts` registers them and resolves the development client.
- `vite/shared/` contains preview and explicit `?style` element imports.
- `src/client/` provides the development runtime for the `$` module.
  `client.d.ts` declares the complete `$` API, including synchronous `GM_*` exports.
  The standalone `global.d.ts` declares the same runtime names for `autoImportGmApi`
  without loading the `$` module. Named `TampermonkeyGM`, `ViolentmonkeyGM`
  and `GreasemonkeyGM` interfaces, with their corresponding info and window
  types, describe manager differences. The built-in auto-imports and
  `gmAutoImportPreset()` share the full list of runtime exports from `$`.
  Development accesses the manager's sandbox through a versioned project-specific document bridge;
  production uses direct GM globals. It never mounts APIs onto the page window.

## Boundaries

Vite owns server settings, HMR, output directories, target and chunk minification.
Vite runs the user's chosen minifier with its options. Monkey assembles minified
chunks without a second pass. When `build.minify` is off (the default), Monkey
uses Oxc to format the main script and Workers and strip JavaScript comments
before emitting metadata. Monkey owns metadata, grants, userscript filenames,
external dependencies and CSS injection. Externals apply only to production.
The standard Vite client build uses a JavaScript entry. Rolldown code splitting
is disabled for the main script and separately for every Worker. Rolldown handles
local dynamic imports, evaluation order, cycles and top-level await within each
bundle. A static external import inside a lazily imported local module can load
at startup. Use `import('dependency')` directly to defer an external request.
Additional JS chunks are rejected, apart from the Vite legacy polyfill entry.

The main entry runs in a strict IIFE, async when it needs top-level await or a
native static import. Named-only global imports read the original global.
Default, namespace and dynamic global imports share getter-based adapters.
Unresolved main imports, computed main import specifiers and remaining main
`import.meta` expressions are build errors. Vite resolves static asset URLs first.

Each Worker runs its entry Blob directly as a native module Worker. The parent
reads external entries and cached ES modules with `GM_getResourceText` and
external assets with `GM_getResourceURL(name, false)`. It converts data URLs
to Blob URLs with the build's MIME type and reuses manager-provided Blob URLs
unchanged. The parent also creates URLs for embedded files emitted by Vite.
After minification, the plugin writes quoted placeholders for assets and cached
modules, including re-exports and dynamic imports. If a placeholder collides
with code in a Worker that uses it, only that resource gets a numeric suffix.
The same key is used across Workers, main-script GM reads and metadata.
Explicit resource names and published filenames remain unchanged.

The userscript shares one MIME lookup table keyed by lowercase file extension,
ignoring any collision suffix. Inline assets share a separate map from resource
names to Base64 data. Worker definitions list only the dependency names they
use. The parent resolves these names and replaces placeholders in reverse allocation order
before creating the entry Blob. The Worker needs no URL fragment or
initialization code for these resources.

A userscript caches Worker entry and dependency URLs for the lifetime of the
document. Each Worker has its own module instances. Static and dynamic
imports of the same resource use the same URL. A dynamic import reads the GM
cache at Worker construction and evaluates the module on first import.
Missing resources can throw synchronously. The browser handles module errors
and message delivery, including during top-level await. GM APIs stay in the
parent. SharedWorker, URL-only Worker exports and nested Workers are
outside the production adapter's supported entry forms.

URL resolvers run in Node. Resources use the built-in `css`, `json`, `raw` and
`url` loaders; further processing belongs in application modules. Dynamic resource
imports resolve module namespace objects with a default export and retain a single
cached promise.

## Verification

`pnpm test` runs Vitest unit, production-build, server and website tests.
`pnpm test:types` checks the public API. Separate declaration projects check the
unified client entry, named manager types and global variables. They also check
that `Window` stays unchanged. Both use `strict: true` and `skipLibCheck: false`
against generated declarations. `pnpm test:browser` uses Playwright Test
in two independent processes: development runs with `NODE_ENV=development`, and
production runs with `NODE_ENV=production`. The suites can also run separately
with `pnpm test:browser:dev` and `pnpm test:browser:build`.

Development browser tests cover cross-origin sandbox imports, lazy modules, CSS,
Workers and HMR. Independent React/Vue/Solid fixtures verify component updates
and state preservation. Production tests execute built userscripts and verify
Worker module loading, internal assets and instance isolation. The optional
`pnpm test:browser:contracts` command checks native inline Worker behavior
outside the default regression run.

`test/support/project.ts` owns project files and Vite lifecycles for both runners.
The Playwright fixtures add an isolated context and mock userscript manager per
test, a separate host-page origin and failure diagnostics. Traces, screenshots,
logs and generated scripts accompany failures. Install Chromium with
`pnpm exec playwright install chromium`; installed Edge can be selected with
`PLAYWRIGHT_CHANNEL=msedge`.

The playgrounds provide manual framework and userscript-manager examples.
Run `pnpm build:playground` to build all four. Browser tests use their own
source fixtures. The script `create-monkey/scripts/update.ps1` updates template
dependencies and builds generated projects against a local plugin package.

The browser harness simulates a userscript manager's sandbox; it is not a replacement
for checking manager-specific restrictions in Tampermonkey or Violentmonkey.
