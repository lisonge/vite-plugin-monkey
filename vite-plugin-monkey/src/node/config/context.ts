import type { NormalizedConfig } from './resolved.ts';
import { createBuildState, type BuildState } from '../build/state.ts';

export interface MonkeyContext {
  readonly config: NormalizedConfig;
  readonly state: BuildState;
}

export const createContext = (config: NormalizedConfig): MonkeyContext => ({
  config,
  state: createBuildState(),
});
