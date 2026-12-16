import type { MonkeyContext } from '../config/context.ts';
import type { ResourceLoader } from '../config/types.ts';

export interface BuildResource {
  loader?: ResourceLoader;
  customName?: boolean;
  name: string;
  url: string;
  grant: 'GM_getResourceText' | 'GM_getResourceURL';
}

export function resourceName({ state }: MonkeyContext, name: string) {
  return state.renamedResources.get(name) ?? name;
}

export function registerBuildResource(
  context: MonkeyContext,
  resource: BuildResource,
) {
  const { config, state } = context;
  const { url, grant } = resource;
  const name = resource.customName
    ? resource.name
    : resourceName(context, resource.name);
  registerResource(state.resources, config.userscript.resource, name, url);
  state.requiredGrants.add(grant);
  return name;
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
