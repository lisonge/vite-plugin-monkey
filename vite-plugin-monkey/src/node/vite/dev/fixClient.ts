import type { Plugin } from 'vite';

export const fixClientFactory = (): Plugin => {
  return {
    name: 'plugin-monkey:fixClient',
    apply: 'serve',
    async transform(code, id) {
      if (/\/vite\/dist\/client\/client\.mjs$/.test(id)) {
        // https://github.com/vitejs/vite/blob/main/packages/vite/src/client/client.ts
        // https://cdn.jsdelivr.net/npm/vite@latest/dist/client/client.mjs
        return code.replace(
          /\b__BASE__\b/g,
          `new URL(__BASE__ || '/', import.meta['url']).href`,
        );
      }
    },
  };
};
