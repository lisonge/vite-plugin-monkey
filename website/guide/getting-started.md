# Getting started {#getting-started}

## Create a new project {#create-a-project}

```sh
pnpm create monkey
```

Name the project `hello-monkey` and select **Vanilla** and **TypeScript**.

```sh
cd hello-monkey
pnpm install
pnpm dev
```

Once Vite starts, skip to [installing the development script](#development).

## Add to an existing Vite project {#install-the-plugin}

```sh
pnpm add -D vite-plugin-monkey
```

Place `monkey()` [at the end of `plugins`](./notes#work-with-other-plugins).

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  server: { open: true },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'Hello Monkey',
        match: ['https://example.org/*'],
      },
    }),
  ],
});
```

```ts
// src/main.ts
document.body.prepend('Hello Monkey');
```

```sh
pnpm exec vite
```

## Development and HMR {#development}

Open the **Local** URL in the terminal, install the development script and leave Vite running.

- For the new project, visit <https://www.google.com/> to see the counter.
- For the existing project example, visit <https://example.org/> to see **Hello Monkey** at the top of the page.

Styles update on save. Reload after editing `src/main.ts`. Reinstall the development script after changing [`userscript.match`](./configuration#userscript).

If loading fails, see [CSP errors](./notes#csp) or [local network permissions](./notes#local-network-access).

## Build and preview {#build}

```sh
pnpm build
pnpm preview
```

`pnpm build` writes `dist/*.user.js` by default. To customize the filename, see [`scriptFile`](./configuration#watch). Disable the `[dev]` script during preview to avoid running both copies.
