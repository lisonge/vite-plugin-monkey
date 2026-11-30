export interface BuildState {
  collectRequireUrls: string[];
  collectResource: Record<string, string>;
  requiredGrants: Set<string>;
}

export const createBuildState = (): BuildState => ({
  collectRequireUrls: [],
  collectResource: Object.create(null),
  requiredGrants: new Set(),
});
