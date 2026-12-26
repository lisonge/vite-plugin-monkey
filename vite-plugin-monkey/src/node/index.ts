import type { Plugin } from 'vite';
import path from 'node:path';
import { createPlugins } from './vite/index.ts';
import { normalizeConfig, normalizeDevConfig } from './config/resolve.ts';
import { validateOptions } from './config/validate.ts';
import type { MonkeyOptions } from './config/types.ts';
import type { NormalizedConfig, SharedConfig } from './config/resolved.ts';

export type * from './types.ts';
export { npmCdn, type NpmCdnOptions } from './npm-cdn.ts';
export { scriptDataUrl } from './script-data-url.ts';
export { gmAutoImportPreset, type GmAutoImportPreset } from './auto-import.ts';

export default (pluginOption: MonkeyOptions): Plugin[] => {
  let shared: SharedConfig;
  let build: NormalizedConfig;
  const rootPlugin: Plugin = {
    name: 'plugin-monkey:root',
    config: {
      order: 'post',
      async handler(config, env) {
        if (env.isPreview) return validateOptions(pluginOption);
        // Vite+ may use the pnpm workspace root as cwd, so prefer the Vite root
        // to resolve the actual workspace package and its relative entry.
        const root = path.resolve(config.root ?? '');
        if (env.command === 'build') {
          build = await normalizeConfig(
            pluginOption,
            root,
            !!config.build?.watch && config.build.write !== false,
          );
          shared = build;
        } else {
          shared = await normalizeDevConfig(pluginOption, root);
        }
      },
    },
  };
  return [
    rootPlugin,
    ...createPlugins(
      () => shared,
      () => build,
      () => pluginOption.scriptFile,
    ),
  ];
};
