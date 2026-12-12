import type { PluginFactory } from '../vite/types.ts';
import { normalizePath } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import { collectRequireUrls } from './global-modules.ts';
import { createPackageResolver } from '../utils/pkg.ts';

export const externalGlobalsFactory: PluginFactory = (getContext) => {
  let context: MonkeyContext;
  return {
    name: 'plugin-monkey:externalGlobals',
    enforce: 'pre',
    apply: 'build',
    config: {
      order: 'post',
      async handler(config) {
        context = await getContext(config.root);
        return {
          build: {
            rolldownOptions: {
              external: Object.keys(context.config.externalGlobals),
            },
          },
        };
      },
    },
    async generateBundle() {
      const used = new Set(Array.from(this.getModuleIds()).map(normalizePath));
      context.state.collectRequireUrls = await collectRequireUrls(
        context.config.externalGlobals,
        used,
        createPackageResolver(this.environment, context.config.entry),
      );
    },
  };
};
