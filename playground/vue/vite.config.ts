import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import UnoCSS from 'unocss/vite';
import { presetMini } from 'unocss';
import monkey, { npmCdn } from 'vite-plugin-monkey';
import { hostPagePlugin, preview, server, userscript } from '../shared.ts';
export default defineConfig(({ mode }) => ({
  plugins: [
    hostPagePlugin(),
    vue(),
    UnoCSS({ presets: [presetMini()] }),
    monkey({
      entry: 'src/main.ts',
      userscript: userscript('Vue'),
      scriptFile: 'vue.user.js',
      externalGlobals:
        mode === 'external'
          ? {
              vue: {
                global: 'Vue',
                url: npmCdn.jsdelivr({ path: 'dist/vue.global.prod.js' }),
              },
              pinia: {
                global: 'Pinia',
                url: npmCdn.jsdelivr({ path: 'dist/pinia.iife.prod.js' }),
              },
              'element-plus': {
                global: 'ElementPlus',
                url: npmCdn.jsdelivr({ path: 'dist/index.full.min.js' }),
              },
            }
          : undefined,
      externalResources:
        mode === 'external'
          ? {
              'element-plus/dist/index.css': {
                loader: 'css',
                url: npmCdn.jsdelivr(),
              },
            }
          : undefined,
    }),
  ],
  server,
  preview,
}));
