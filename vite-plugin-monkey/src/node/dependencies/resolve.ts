import type { Environment } from 'vite';
import type { DependencyUrl, PackageContext } from '../config/types.ts';
import { getNpmCdnPath } from '../npm-cdn.ts';
import { createPackageResolver, type PackageResolver } from '../utils/pkg.ts';

export async function resolveDependency(
  resolvePackage: PackageResolver,
  importName: string,
  dependency: DependencyUrl,
  packages?: Map<string | undefined, PackageContext>,
) {
  if (typeof dependency === 'string') return { url: dependency };
  const path = getNpmCdnPath(dependency);
  const pkg = packages?.get(path) ?? (await resolvePackage(importName, path));
  packages?.set(path, pkg);
  return { url: await dependency(pkg), pkg };
}

// Imports and resources map each specifier to one URL per build.
export function createDependencyResolver(
  environment: Environment,
  entry: string,
) {
  const resolvePackage = createPackageResolver(environment, entry);
  const cache = new Map<string, ReturnType<typeof resolveDependency>>();
  return (name: string, url: DependencyUrl) => {
    let pending = cache.get(name);
    if (!pending) {
      pending = resolveDependency(resolvePackage, name, url);
      cache.set(name, pending);
    }
    return pending;
  };
}

export type DependencyResolver = ReturnType<typeof createDependencyResolver>;
