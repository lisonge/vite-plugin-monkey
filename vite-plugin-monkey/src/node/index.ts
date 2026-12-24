import type { Plugin } from 'vite';
import path from 'node:path';
import factories from './vite/index.ts';
import { normalizeConfig } from './config/resolve.ts';
import type { MonkeyOptions } from './config/types.ts';
import type { NormalizedConfig } from './config/resolved.ts';

export type * from './types.ts';
export { npmCdn, type NpmCdnOptions } from './npm-cdn.ts';
export { scriptDataUrl } from './script-data-url.ts';
export { gmAutoImportPreset, type GmAutoImportPreset } from './auto-import.ts';

export default (pluginOption: MonkeyOptions): Plugin[] => {
  let options: NormalizedConfig;
  const rootPlugin: Plugin = {
    name: 'plugin-monkey:root',
    config: {
      order: 'post',
      async handler(config, env) {
        // Vite+ may use the pnpm workspace root as cwd, so prefer the Vite root
        // to resolve the actual workspace package and its relative entry.
        options = await normalizeConfig(
          pluginOption,
          path.resolve(config.root ?? ''),
          env.command === 'build' &&
            !!config.build?.watch &&
            config.build.write !== false,
        );
      },
    },
  };
  return [rootPlugin, ...factories.map((factory) => factory(() => options))];
};
