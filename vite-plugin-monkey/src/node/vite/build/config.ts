import type { PluginFactory } from '../types.ts';
import type { UserConfig } from 'vite';
import { assetMarker } from '../../assets/resolve.ts';

export const configFactory: PluginFactory = (getConfig) => {
  return {
    name: 'plugin-monkey:config',
    apply: 'build',
    config: {
      order: 'post',
      handler(userConfig): UserConfig {
        const options = getConfig();
        const build = (userConfig.build ??= {});
        const rolldown = (build.rolldownOptions ??= {});
        const output = (rolldown.output ??= {});
        for (const item of Array.isArray(output) ? output : [output]) {
          item.codeSplitting = false;
          if (options.assetPublicPath)
            item.assetFileNames ??= '[name]-[hash][extname]';
        }
        return {
          experimental: {
            renderBuiltUrl(filename, context) {
              if (context.type === 'asset') {
                return assetMarker(filename);
              }
              const existing = userConfig.experimental?.renderBuiltUrl;
              return existing?.(filename, context);
            },
          },
          build: {
            assetsInlineLimit: options.assetPublicPath
              ? 0
              : Number.MAX_SAFE_INTEGER,
            chunkSizeWarningLimit: Number.MAX_SAFE_INTEGER,
            assetsDir: './',
            cssCodeSplit: false,
            minify: userConfig.build?.minify ?? false,
            cssMinify: userConfig.build?.cssMinify ?? true,
            sourcemap: false,
            rolldownOptions: {
              input: options.entry,
              preserveEntrySignatures: false,
              external: Object.keys(options.externalGlobals),
              onLog(level, log, defaultHandler) {
                // ignore top-level await warning
                if (
                  level === 'warn' &&
                  log.code === 'TOLERATED_TRANSFORM' &&
                  log.message.includes('Top-level await is not available')
                ) {
                  return;
                }
                defaultHandler(level, log);
              },
              experimental: {
                // https://github.com/rolldown/rolldown/issues/9006
                attachDebugInfo: 'none',
              },
            },
          },
        };
      },
    },
  };
};
