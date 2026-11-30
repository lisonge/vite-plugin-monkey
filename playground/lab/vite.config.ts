import { defineConfig } from 'vite';
import monkey, { npmCdn } from 'vite-plugin-monkey';
import { hostPagePlugin, preview, server, userscript } from '../shared.ts';
export default defineConfig(({ mode }) => ({
  plugins: [
    hostPagePlugin(),
    monkey({
      entry: 'src/main.ts',
      userscript: userscript('lab'),
      scriptFile: 'lab.user.js',
      metaFile: true,
      assetPublicPath:
        mode === 'external' ? 'http://localhost:4173/' : undefined,
      externalResources:
        mode === 'external'
          ? {
              'normalize.css?raw': { loader: 'raw', url: npmCdn.jsdelivr() },
              'normalize.css?url': { loader: 'url', url: npmCdn.jsdelivr() },
            }
          : undefined,
    }),
  ],
  server,
  preview,
}));
