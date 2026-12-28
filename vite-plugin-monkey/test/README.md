# Tests

Node tests use Vitest. Browser tests use Playwright Test with real, headless
Chromium. The browser suite has separate development and production processes,
and each test owns its temporary project, browser context and Vite instances.

Run from the repository root:

| Command                       | Purpose                                                |
| ----------------------------- | ------------------------------------------------------ |
| `pnpm test`                   | All plugin and website Node tests, once                |
| `pnpm test:watch`             | Watch Node test and source changes                     |
| `pnpm test --project build`   | Only real production builds                            |
| `pnpm test --project serve`   | Only development server tests                          |
| `pnpm test:types`             | Type-check source, tests, public API and configuration |
| `pnpm test:coverage`          | Plugin Node source coverage in `coverage/`             |
| `pnpm test:browser`           | Development and production browser suites              |
| `pnpm test:browser:dev`       | Development browser suite                              |
| `pnpm test:browser:build`     | Production browser suite                               |
| `pnpm test:browser:contracts` | Optional inline Worker module contracts                |

Install the browser once with `pnpm exec playwright install chromium`. An
installed Edge can be selected by setting `PLAYWRIGHT_CHANNEL=msedge`.

Type declaration tests use generated package declarations. Run
`pnpm --filter vite-plugin-monkey build` before `pnpm test:types`. This is
release/type verification; playground development and runtime tests load source
directly.

GM declaration checks load the single `vite-plugin-monkey/client` entry and
verify the complete `$` API. Manager-specific method and return-value checks
use named types such as `TampermonkeyGM`, `ViolentmonkeyGM` and `GreasemonkeyGM`
from that same module. The auto-import preset covers all runtime exports.
The client and global declaration checks run in separate TypeScript projects,
both with `strict: true` and `skipLibCheck: false`. `types/tsconfig.json` checks
the unified client entry and named manager types; `types/tsconfig.global.json`
checks that `global.d.ts` exposes bare names without declaring `$` or extending `Window`.

## Test layers

| Directory             | Runner          | Coverage                                                         |
| --------------------- | --------------- | ---------------------------------------------------------------- |
| `unit/`               | Vitest          | Metadata, configuration and transformations                      |
| `build/`              | Vitest          | Real Vite production builds, emitted files and Node VM execution |
| `serve/`              | Vitest          | Real Vite servers, HTTP endpoints and transformed modules        |
| `types/`              | TypeScript      | Compile-time plugin option and GM API assertions                 |
| `browser/dev/`        | Playwright Test | Cross-origin development runtime, Workers, CSS and framework HMR |
| `browser/build/`      | Playwright Test | Built userscripts, Worker resource loading and module semantics  |
| `browser/contracts/`  | Playwright Test | Optional experiments outside the default regression suite        |
| `website/.vitepress/` | Vitest          | Website contracts                                                |

Vitest projects use forked workers with file isolation. Build tests run with
`NODE_ENV=production`; serve tests run with `NODE_ENV=development`.
`build/execution.test.ts` checks synchronous startup and thrown errors before
the next microtask, top-level await boundaries, cycles, deferred local module
execution, CSS injection and rejection of extra JS entries. It checks that
Monkey preserves Vite's minifier settings and only formats the main script
and Workers when minification is disabled.
`build/import-meta.test.ts` checks build-resolvable asset URLs and rejects
remaining module metadata in main scripts.
`build/global-wrapper.test.ts` runs the live-read, default/namespace,
frozen-value and call/tag contracts with and without local dynamic imports,
both with and without Oxc minification. It also checks the
direct wrapper's top-level await and unused side-effect import behavior.
`pnpm test:browser` starts two separate Playwright Test processes with those same
environments. This also separates dependencies loaded by Vite and framework
plugins; changing `NODE_ENV` between cases in one process would leave their
module caches shared.

Development browser tests check GM imports, cross-origin modules, lazy imports,
CSS, Workers and HMR. React, Vue and Solid use small source fixtures under
`fixtures/frameworks/`. Their tests edit a component and verify both the updated
UI and preserved counter state. They do not build or mutate `playground/`.

## Fixtures and diagnostics

`support/project.ts` owns temporary projects and cleanup independently of either
runner. `support/fixture.ts` adapts it to Vitest; `support/browser.ts` adapts it to
Playwright Test and exports `test` and `expect`. Both runners expose the same
`project` fixture for file writes, builds and Vite servers. `buildOutput()` and
`userScript()` select completed build output; `nextBuild()` waits for a watch
rebuild while its watcher remains owned by the project.

Browser tests receive a shared set of fixtures:

- `project` creates files, copies source fixtures and starts Vite builds/servers.
- `page` uses Playwright's isolated context. Chromium is reused by the worker
  process, while storage, pages and mock manager state are isolated per test.
- `host` provides a local page origin separate from the Vite server.
- `userscript` installs the development bridge or runs a production userscript
  with the mock manager.
- `diagnostics` records console messages, browser errors and network activity.

The fixtures close servers, Workers, contexts and temporary projects after each
test, including failed cases. Inputs copied from `fixtures/` can be edited
without changing shared source files. External-dependency cases use local
packages and resource bytes instead of relying on a CDN.

Playwright keeps traces and screenshots on failure. Diagnostic logs and generated
userscripts are attached to the failing test. Results live in
`test-results/dev/`, `test-results/build/` or `test-results/contracts/`; HTML
reports use the matching directories under `playwright-report/`.

For example, open the production report with:

```sh
pnpm exec playwright show-report playwright-report/build
```

## Production Workers

`build/workers.test.ts` checks the real Vite pipeline, resource metadata, custom
output paths, publicDir assets, permission errors and watch rebuild cleanup.
It also checks native inline source preservation, unresolved-import rejection,
and watch transitions when an inline Worker adds or removes assets.
The production browser suite executes emitted userscripts with an in-memory
userscript manager. It covers inline/resource modes with `?worker`,
`?worker&inline`, and the static `new Worker(new URL(...))` syntax. The manager
returns data URLs and Blob URLs from actual build output.

`browser/build/worker-inline.spec.ts` exercises native inline Workers with
embedded WASM/SVG, top-level await, module URLs and minification. Shared-entry
tests verify that inline and external entries coexist in either import order.
`browser/build/worker-direct.spec.ts` verifies that plain Workers and Workers
with cached imports both run their own entry module directly.

Runtime assertions cover synchronous GM reads, deferred evaluation, namespace
caching, cycles, live bindings, top-level await, independent instances,
SVG/binary/WASM resources, MIME types, transfer detachment and startup errors.
`unit/worker-runtime.test.ts` checks URL reuse, placeholder replacement, byte preservation
and retries after the browser rejects a Worker constructor.

The default production suite runs the module fixtures through `?worker`.
`pnpm test:browser:contracts` runs the same tests through `?worker&inline`.
Both use the production plugin and check cycles, live bindings, dynamic import
caching, top-level await ordering and rejection, and instance isolation.
Message-driven gates control asynchronous execution.

## Manual examples and template checks

Run `pnpm build:playground` to build all four [playgrounds](../../playground/README.md).
Automated browser tests use projects from `test/fixtures/`. The browser harness
simulates a userscript manager. Checking manager-specific restrictions and
page CSP still requires an installed extension.

The PowerShell script `create-monkey/scripts/update.ps1` updates template dependencies,
generates all 16 variants in a temporary directory and builds them with the
locally packed plugin. It also runs each template's optional `check` script.

Node coverage describes plugin source and excludes generated code executed
inside a VM or browser.
