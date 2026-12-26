import type { PluginFactory } from '../types.ts';
import type { SharedConfig } from '../../config/resolved.ts';
import { fileURLToPath } from 'node:url';
import { normalizePath } from 'vite';
import { existFile } from '../../utils/files.ts';
import {
  createDevBridge,
  bridgeModuleCode,
  type DevBridge,
} from '../../dev/bridge.ts';
import {
  configModuleId,
  resolvedConfigModuleId,
  localHost,
} from '../../dev/paths.ts';
import { attachDevRoutes } from '../../dev/routes.ts';
import { installationMetadata } from '../../dev/scripts.ts';
import { createContext, type MonkeyContext } from '../../config/context.ts';

const metadataKey = Symbol.for('vite-plugin-monkey:dev-metadata');

export const serverFactory: PluginFactory<SharedConfig> = (getConfig) => {
  let context: MonkeyContext;
  let bridge: DevBridge;
  return {
    name: 'plugin-monkey:server',
    apply: 'serve',
    async resolveId(source) {
      if (source === configModuleId) return resolvedConfigModuleId;
      if (source !== '$') return;
      // Workspace loads source; published builds resolve the sibling client bundle.
      const sourceEntry = fileURLToPath(
        new URL('../../../client/index.ts', import.meta.url),
      );
      return normalizePath(
        (await existFile(sourceEntry))
          ? sourceEntry
          : fileURLToPath(new URL('../client/index.js', import.meta.url)),
      );
    },
    load(id) {
      if (id === resolvedConfigModuleId) return bridgeModuleCode(bridge);
    },
    config: {
      order: 'post',
      handler(userConfig, env) {
        const preview = {
          host: userConfig.preview?.host ?? localHost,
          cors: true,
        };
        if (env.isPreview) return { preview };
        context = createContext(getConfig());
        bridge = createDevBridge(context.config.entry);
        return {
          optimizeDeps: { exclude: ['$', configModuleId] },
          preview,
          server: { host: userConfig.server?.host ?? localHost, cors: true },
        };
      },
    },
    async configureServer(server) {
      attachDevRoutes(server, context, bridge);
      if (!server.httpServer) return;
      const metadata = server.config.server.open
        ? await installationMetadata(context)
        : undefined;
      // Vite reuses the server object across config reloads once it starts
      // listening. Vite handles the initial open itself.
      server.httpServer.once('listening', () => {
        const previous = Reflect.get(server, metadataKey);
        Reflect.set(server, metadataKey, metadata);
        if (
          metadata !== undefined &&
          previous !== undefined &&
          previous !== metadata
        )
          server.openBrowser();
      });
    },
  };
};
