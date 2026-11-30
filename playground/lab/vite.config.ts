import { defineConfig } from 'vite';
import monkey, { npmCdn } from 'vite-plugin-monkey';
import { hostPagePlugin, preview, server, userscript } from '../shared.ts';
export default defineConfig(({ mode }) => ({
  plugins: [
    hostPagePlugin(),
    monkey({
      entry: 'src/main.ts',
      userscript: userscript('lab'),
      output: { script: 'lab.user.js', meta: true },
      assets:
        mode === 'external'
          ? { publicPath: 'http://localhost:4173/' }
          : undefined,
      externalResources:
        mode === 'external'
          ? {
              'normalize.css?raw': npmCdn.jsdelivr({ loader: 'raw' }),
              'normalize.css?url': npmCdn.jsdelivr({ loader: 'url' }),
            }
          : undefined,
    }),
  ],
  server,
  preview,
}));
