import type { Grant, GrantValue } from '../config/types.ts';
import type { MonkeyContext } from '../config/context.ts';
import { grantNames } from './names.ts';

export function isGrantValue(value: unknown): value is GrantValue {
  return (
    value === 'none' ||
    (Array.isArray(value) && value.every((name) => grantNames.includes(name)))
  );
}

export function callGrant(
  grant: (grants: Grant[]) => GrantValue,
  defaults: readonly Grant[],
) {
  const result = grant([...defaults]);
  if (!isGrantValue(result))
    throw new Error(
      '[plugin-monkey] userscript.grant callback must synchronously return none or an array of supported grant names',
    );
  return result;
}

export function buildGrants(
  { state }: MonkeyContext,
  detected: ReadonlySet<string>,
) {
  return grantNames.filter(
    (name) =>
      detected.has(name) ||
      state.optionalGrants.has(name) ||
      state.requiredGrants.has(name),
  );
}

export function resolveGrants(
  context: MonkeyContext,
  mode: 'serve' | 'build',
  detected: ReadonlySet<string> = new Set(),
  selected?: GrantValue,
): readonly string[] {
  const { config, state } = context;
  const { grant } = config.userscript;
  const defaults =
    mode === 'serve' ? grantNames : buildGrants(context, detected);
  if (grant === undefined) return defaults;
  const result =
    selected ??
    (typeof grant === 'function' ? callGrant(grant, defaults) : grant);
  if (result === 'none') {
    if (state.requiredGrants.size)
      throw new Error(
        '[plugin-monkey] userscript.grant none conflicts with required APIs: ' +
          [...state.requiredGrants].join(', '),
      );
    return ['none'];
  }
  for (const name of state.requiredGrants)
    if (!result.includes(name))
      throw new Error(
        `[plugin-monkey] userscript.grant${typeof grant === 'function' ? ' callback' : ''} must include ${name} for resource loading`,
      );
  return [...new Set(result)];
}
