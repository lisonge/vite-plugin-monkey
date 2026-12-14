import type { Grant } from '../config/types.ts';

export interface BuildState {
  collectRequireUrls: string[];
  collectResource: Record<string, string>;
  requiredGrants: Set<Grant>;
}

export const createBuildState = (): BuildState => ({
  collectRequireUrls: [],
  collectResource: Object.create(null),
  requiredGrants: new Set(),
});
