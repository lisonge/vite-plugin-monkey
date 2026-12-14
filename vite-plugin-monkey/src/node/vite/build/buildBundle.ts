import type { PluginFactory } from '../types.ts';
import path from 'node:path';
import { createContext } from '../../config/context.ts';
import { prepareBuild } from '../../build/prepare.ts';
import { renderScript } from '../../build/render.ts';
import { emitUserscript } from '../../build/emit.ts';
import { resolveGlobals } from '../../dependencies/global-modules.ts';

export const buildBundleFactory: PluginFactory = (getConfig) => {
  return {
    name: 'plugin-monkey:buildBundle',
    apply: 'build',
    enforce: 'post',
    async generateBundle(output, bundle, isWrite) {
      const viteConfig = this.environment.config;
      const context = createContext(getConfig());
      const input = await prepareBuild(this, context, bundle, viteConfig);
      const { bindings, requireUrls } = await resolveGlobals(
        this,
        context.config,
      );
      context.state.requireUrls = requireUrls;
      const rendered = await renderScript(input, bindings, viteConfig, context);
      await emitUserscript(
        this,
        context,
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
