import type { GlobalDependency, PackageContext } from '../config/types.ts';
import type { PackageResolver } from '../utils/pkg.ts';
import { getNpmCdnPath } from '../npm-cdn.ts';

export function getGlobalBindings(
  externalGlobals: Readonly<Record<string, GlobalDependency>>,
) {
  return Object.fromEntries(
    Object.entries(externalGlobals).map(([name, dependency]) => [
      name,
      dependency.global,
    ]),
  );
}

export async function collectRequireUrls(
  externalGlobals: Readonly<Record<string, GlobalDependency>>,
  used: ReadonlySet<string>,
  resolvePackage: PackageResolver,
) {
  const urls: string[] = [];
  for (const [moduleName, external] of Object.entries(externalGlobals)) {
    if (!used.has(moduleName)) continue;
    const packages = new Map<string | undefined, PackageContext>();
    for (const url of Array.isArray(external.url)
      ? external.url
      : [external.url]) {
      if (typeof url === 'string') {
        urls.push(url);
        continue;
      }
      const path = getNpmCdnPath(url);
      let pkg = packages.get(path);
      if (!pkg) {
        pkg = await resolvePackage(moduleName, path);
        packages.set(path, pkg);
      }
      urls.push(await url(pkg));
    }
  }
  return urls;
}
