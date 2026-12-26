import type { Plugin } from 'vite';
import type { NormalizedConfig } from '../config/resolved.ts';
export interface PluginFactory<Config = NormalizedConfig> {
  (getConfig: () => Config): Plugin;
}
