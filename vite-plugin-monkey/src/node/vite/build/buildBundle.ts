import type { PluginFactory } from '../types.ts';
import type { ResolvedConfig } from 'vite';
import path from 'node:path';
import type { MonkeyContext } from '../../config/context.ts';
import { prepareBuild } from '../../build/prepare.ts';
import { renderScript } from '../../build/render.ts';
import { emitUserscript } from '../../build/emit.ts';
import { getGlobalBindings } from '../../dependencies/global-modules.ts';

export const buildBundleFactory: PluginFactory = (getContext) => {
  let context: MonkeyContext;
  let viteConfig: ResolvedConfig;
  return {
    name: 'plugin-monkey:buildBundle',
    apply: 'build',
    enforce: 'post',
    config: {
      order: 'post',
      async handler(config) {
        context = await getContext(config.root);
      },
    },
    configResolved(config) {
      viteConfig = config;
    },
    async generateBundle(output, bundle, isWrite) {
      const input = await prepareBuild(this, context, bundle, viteConfig);
      const globals = getGlobalBindings(context.config.externalGlobals);
      const usedGlobals = Object.fromEntries(
        Array.from(this.getModuleIds())
          .filter((id) => Object.hasOwn(globals, id))
          .map((id) => [id, globals[id]]),
      );
      const rendered = await renderScript(
        input,
        usedGlobals,
        viteConfig,
        context,
      );
      await emitUserscript(
        this,
        context.config,
        context.state,
        bundle,
        input,
        rendered,
        viteConfig.build.watch && isWrite
          ? path.resolve(
              viteConfig.root,
              output.dir ?? viteConfig.build.outDir,
              context.config.scriptFile,
            )
          : undefined,
      );
    },
  };
};
