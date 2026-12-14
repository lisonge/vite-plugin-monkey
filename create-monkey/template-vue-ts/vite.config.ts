import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import monkey, { npmCdn } from 'vite-plugin-monkey';
// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    monkey({
      entry: 'src/main.ts',
      userscript: {
        icon: 'https://vitejs.dev/logo.svg',
        namespace: 'npm/vite-plugin-monkey',
        match: ['https://www.google.com/*'],
      },
      externalGlobals: {
        vue: {
          global: 'Vue',
          url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
        },
      },
    }),
  ],
});
