import type { GrantValue } from '../config/types.ts';
import type { MonkeyContext } from '../config/context.ts';
import { grantNames } from './names.ts';

export function isGrantValue(value: unknown): value is GrantValue {
  return (
    value === 'none' ||
    (Array.isArray(value) && value.every((name) => grantNames.includes(name)))
  );
}

export function resolveGrants(
  { config, state }: MonkeyContext,
  mode: 'serve' | 'build',
  detected: ReadonlySet<string> = new Set(),
): readonly string[] {
  const { grant } = config.userscript;
  const defaults =
    mode === 'serve'
      ? grantNames
      : grantNames.filter(
          (name) => detected.has(name) || state.requiredGrants.has(name),
        );
  if (grant === undefined) return defaults;
  const result = typeof grant === 'function' ? grant([...defaults]) : grant;
  if (typeof grant === 'function' && !isGrantValue(result))
    throw new Error(
      '[plugin-monkey] userscript.grant callback must synchronously return none or an array of supported grant names',
    );
  if (result === 'none') {
    if (mode === 'build' && defaults.length)
      throw new Error(
        '[plugin-monkey] userscript.grant none conflicts with required APIs: ' +
          defaults.join(', '),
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
