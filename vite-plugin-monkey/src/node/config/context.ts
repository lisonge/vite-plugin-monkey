import type { NormalizedConfig, SharedConfig } from './resolved.ts';
import { createBuildState, type BuildState } from '../build/state.ts';

export interface MonkeyContext<Config extends SharedConfig = SharedConfig> {
  readonly config: Config;
  readonly state: BuildState;
}

export type BuildContext = MonkeyContext<NormalizedConfig>;

export const createContext = <Config extends SharedConfig>(
  config: Config,
): MonkeyContext<Config> => ({
  config,
  state: createBuildState(),
});
