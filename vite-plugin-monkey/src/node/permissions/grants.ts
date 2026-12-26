import type {
  Grant,
  GrantValue,
  ImportDependency,
  Userscript,
} from '../config/types.ts';
import type { MonkeyContext } from '../config/context.ts';
import { grantNames } from './names.ts';

export function isGrantValue(value: unknown): value is GrantValue {
  return (
    value === 'none' ||
    (Array.isArray(value) && value.every((name) => grantNames.includes(name)))
  );
}

function selectGrants(
  grant: Userscript['grant'],
  defaults: Grant[],
): GrantValue {
  if (typeof grant !== 'function') return grant ?? defaults;
  const result = grant([...defaults]);
  if (!isGrantValue(result))
    throw new Error(
      '[plugin-monkey] userscript.grant callback must synchronously return none or an array of supported grant names',
    );
  return result;
}

function grantList(value: GrantValue): string[] {
  return value === 'none' ? ['none'] : [...new Set(value)];
}

export function resolveServeGrants({ config }: MonkeyContext) {
  return grantList(selectGrants(config.userscript.grant, grantNames));
}

function allowsCache(grant: GrantValue) {
  return grant !== 'none' && grant.includes('GM_getResourceText');
}

// Fixed grants can rule out inspection before any module is read or fetched.
export function resolveImportCache(
  grant: Userscript['grant'],
  resource: ImportDependency['resource'] = false,
): NonNullable<ImportDependency['resource']> {
  if (resource !== 'auto') return resource;
  return grant === undefined ||
    typeof grant === 'function' ||
    allowsCache(grant)
    ? 'auto'
    : false;
}

export function createBuildGrants(
  { config, state }: MonkeyContext,
  detected: ReadonlySet<string>,
  options?: { defaultCss: boolean; hasExternalAssets: () => boolean },
) {
  const { grant } = config.userscript;
  const requested = new Set(detected);
  // The default injector can fall back to the DOM without GM_addStyle.
  if (options?.defaultCss) requested.add('GM_addStyle');
  let selected: GrantValue | undefined;
  function select() {
    return (selected ??= selectGrants(
      grant,
      grantNames.filter(
        (name) => requested.has(name) || state.requiredGrants.has(name),
      ),
    ));
  }

  function allowAutoCache() {
    if (typeof grant !== 'function') return true;
    // Workers and asset URLs are finalized after choosing the cache policy.
    // Include their candidate grants in the callback's single invocation.
    requested.add('GM_getResourceText');
    if (options?.hasExternalAssets()) requested.add('GM_getResourceURL');
    return allowsCache(select());
  }

  function resolve(warn?: (message: string) => void) {
    const result = select();
    // Required grants can still be added while rendering the final script.
    if (result === 'none' && state.requiredGrants.size)
      throw new Error(
        '[plugin-monkey] userscript.grant none conflicts with required APIs: ' +
          [...state.requiredGrants].join(', '),
      );
    const grants = grantList(result);
    for (const name of state.requiredGrants)
      if (!grants.includes(name))
        throw new Error(
          `[plugin-monkey] userscript.grant${typeof grant === 'function' ? ' callback' : ''} must include ${name} for resource loading`,
        );
    const missing = [...detected].filter((name) => !grants.includes(name));
    if (missing.length)
      warn?.(
        `[plugin-monkey] userscript.grant omits detected APIs: ${missing.join(', ')}. These APIs may be unavailable at runtime.`,
      );
    return grants;
  }

  return { allowAutoCache, resolve };
}
