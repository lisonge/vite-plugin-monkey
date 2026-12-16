import path from 'node:path';
import { memoize } from '../utils/memoize.ts';
import type { Environment } from 'vite';
import type { DependencyUrl } from '../config/types.ts';
import { createPackageResolver, type PackageResolver } from '../utils/pkg.ts';

export async function resolveDependency(
  resolvePackage: PackageResolver,
  importName: string,
  dependency: DependencyUrl,
) {
  if (typeof dependency === 'string') return { url: dependency };
  const { path: cdnPath, local = true } = dependency;
  const { pkg, root } = await resolvePackage(importName, cdnPath);
  return {
    url: await dependency.resolve(pkg),
    pkg,
    localFile: local
      ? path.join(root, pkg.resolveName.split(/[?#]/)[0])
      : undefined,
  };
}

// Reuse package metadata across transform, virtual modules and final output.
// Each watch build starts with fresh resolution, including failed lookups.
const resolvers = new WeakMap<Environment, DependencyResolver>();
export function resetDependencies(environment: Environment) {
  resolvers.delete(environment);
}

export type DependencyResolver = (
  name: string,
  url: DependencyUrl,
) => ReturnType<typeof resolveDependency>;

export function getDependencyResolver(
  environment: Environment,
  entry: string,
): DependencyResolver {
  const existing = resolvers.get(environment);
  if (existing) return existing;
  let resolvePackage: PackageResolver | undefined;
  const byName = memoize((name: string) => {
    const getPackage = memoize((path: string | undefined) => {
      resolvePackage ??= createPackageResolver(environment, entry);
      return resolvePackage(name, path);
    });
    return memoize((link: DependencyUrl) =>
      resolveDependency((_, path) => getPackage(path), name, link),
    );
  });
  const resolve: DependencyResolver = (name, url) => byName(name)(url);
  resolvers.set(environment, resolve);
  return resolve;
}
