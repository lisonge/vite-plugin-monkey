import type { MonkeyContext } from '../config/context.ts';
import type { ResourceLoader } from '../config/types.ts';

export interface BuildResource {
  loader?: ResourceLoader;
  name: string;
  url: string;
  grant: 'GM_getResourceText' | 'GM_getResourceURL';
}

export function registerBuildResource(
  { config, state }: MonkeyContext,
  { name, url, grant }: BuildResource,
) {
  registerResource(state.resources, config.userscript.resource, name, url);
  state.requiredGrants.add(grant);
}

/** Register into the internal null-prototype dictionary, checking declared URL conflicts. */
export function registerResource(
  collected: Record<string, string>,
  declared: Readonly<Record<string, string>> | undefined,
  name: string,
  url: string,
): void {
  if (
    [
      collected[name],
      declared && Object.hasOwn(declared, name) ? declared[name] : undefined,
    ].some((previous) => previous !== undefined && previous !== url)
  )
    throw new Error('[plugin-monkey] Conflicting resource name: ' + name);
  collected[name] = url;
}
