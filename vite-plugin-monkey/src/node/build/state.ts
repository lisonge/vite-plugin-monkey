import type { Grant } from '../config/types.ts';

export interface BuildState {
  requireUrls: string[];
  resources: Record<string, string>;
  requiredGrants: Set<Grant>;
}

export const createBuildState = (): BuildState => ({
  requireUrls: [],
  resources: Object.create(null),
  requiredGrants: new Set(),
});
