import type { Grant } from '../config/types.ts';

export interface BuildState {
  requireUrls: string[];
  resources: Record<string, string>;
  renamedResources: Map<string, string>;
  optionalGrants: Set<Grant>;
  requiredGrants: Set<Grant>;
}

export const createBuildState = (): BuildState => ({
  requireUrls: [],
  resources: Object.create(null),
  renamedResources: new Map(),
  optionalGrants: new Set(),
  requiredGrants: new Set(),
});
