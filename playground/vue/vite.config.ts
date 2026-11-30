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
      output: { script: 'vue.user.js' },
      externalGlobals:
        mode === 'external'
          ? {
              vue: npmCdn.jsdelivr({
                global: 'Vue',
                path: 'dist/vue.global.prod.js',
              }),
              pinia: npmCdn.jsdelivr({
                global: 'Pinia',
                path: 'dist/pinia.iife.prod.js',
              }),
              'element-plus': npmCdn.jsdelivr({
                global: 'ElementPlus',
                path: 'dist/index.full.min.js',
              }),
            }
          : undefined,
      externalResources:
        mode === 'external'
          ? {
              'element-plus/dist/index.css': npmCdn.jsdelivr({ loader: 'css' }),
            }
          : undefined,
    }),
  ],
  server,
  preview,
}));
