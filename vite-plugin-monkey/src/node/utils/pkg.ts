import fs from 'node:fs/promises';
import path from 'node:path';
import { createIdResolver, normalizePath, type Environment } from 'vite';
import type { PackageContext } from '../config/types.ts';
import { existFile } from './files.ts';

interface RawPackageJson {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  author?: string | { name: string };
  homepage?: string;
  repository?: string | { url?: string };
  bugs?: string | { url?: string };
}

interface PackageJson {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  author?: string;
  homepage?: string;
  repository?: string;
  bugs?: string;
}

export const getProjectPkg = async (root: string): Promise<PackageJson> => {
  let dir = path.resolve(root);
  let rawPkg: RawPackageJson | undefined;
  while (true) {
    const filename = path.join(dir, 'package.json');
    try {
      const source = await fs.readFile(filename, 'utf-8');
      try {
        rawPkg = JSON.parse(source);
      } catch (cause) {
        throw new Error(`[plugin-monkey] Invalid JSON in ${filename}`, {
          cause,
        });
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const pkg: PackageJson = {};
  if (!rawPkg) return pkg;
  Object.entries(rawPkg).forEach(([k, v]) => {
    if (typeof v == 'string') {
      Reflect.set(pkg, k, v);
    }
  });
  if (
    typeof rawPkg.author === 'object' &&
    typeof rawPkg.author?.name == 'string'
  ) {
    pkg.author = rawPkg.author.name;
  }
  if (typeof rawPkg.bugs === 'object' && typeof rawPkg.bugs?.url == 'string') {
    pkg.bugs = rawPkg.bugs.url;
  }
  if (
    typeof rawPkg.repository === 'object' &&
    typeof rawPkg.repository?.url == 'string'
  ) {
    const { url } = rawPkg.repository;
    if (url.startsWith('http')) {
      pkg.repository = url;
    } else if (url.startsWith('git+http')) {
      pkg.repository = url.substring(4);
    }
  }
  return pkg;
};

const packageRootFromPath = (filename: string) =>
  normalizePath(filename).match(
    /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)(?:\/|$)/,
  )?.[1];

const findInstalledPackage = async (
  name: string,
  entry: string,
): Promise<string | undefined> => {
  let dir = path.dirname(entry);
  while (true) {
    const packageRoot = path.join(dir, 'node_modules', name);
    if (await existFile(path.join(packageRoot, 'package.json')))
      return packageRoot;
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
};

export function createPackageResolver(environment: Environment, entry: string) {
  const resolve = createIdResolver(environment.config);
  return async (
    importName: string,
    cdnPath?: string,
  ): Promise<PackageContext> => {
    const id = importName.split('?')[0];
    const aliased = (await resolve(environment, id, entry, true)) ?? id;
    const getInstalledRoot = async () => {
      if (path.isAbsolute(aliased)) return packageRootFromPath(aliased);
      const name = aliased.match(/^(@[^/]+\/[^/]+|[^./@][^/:]*)/)?.[0];
      if (!name) return;
      return findInstalledPackage(
        name,
        environment.config.resolve.dedupe.includes(name)
          ? path.join(environment.config.root, 'index.html')
          : entry,
      );
    };
    let root: string | undefined;
    let resolveName = cdnPath;
    if (cdnPath !== undefined) {
      // A CDN file need not be exported, or even installed locally.
      root = await getInstalledRoot();
    } else {
      const resolved = await resolve(environment, id, entry);
      if (!resolved || !path.isAbsolute(resolved))
        throw new Error(
          `[plugin-monkey] Cannot resolve npm dependency ${importName} to a file`,
        );
      const filename = resolved.split('?')[0];
      root = packageRootFromPath(filename);
      if (!root || !(await existFile(path.join(root, 'package.json')))) {
        // Workspace packages may resolve through node_modules symlinks.
        const installed = await getInstalledRoot();
        root = installed ? await fs.realpath(installed) : undefined;
      }
      if (root) {
        const relative = path.relative(root, filename);
        if (
          relative === '..' ||
          relative.startsWith('..' + path.sep) ||
          path.isAbsolute(relative)
        )
          root = undefined;
        else resolveName = normalizePath(relative);
      }
    }
    if (!root || !(await existFile(path.join(root, 'package.json'))))
      throw new Error(
        `[plugin-monkey] Dependency ${importName} does not resolve to an installed npm package`,
      );
    // Ignore subdirectory package.json files such as preact/hooks/package.json.
    const pkg: RawPackageJson = JSON.parse(
      await fs.readFile(path.join(root, 'package.json'), 'utf8'),
    );
    if (!pkg.name)
      throw new Error(
        `[plugin-monkey] Missing npm package name for ${importName}`,
      );
    if (pkg.version === undefined)
      environment.logger.warn(
        `[plugin-monkey] not found module ${importName} version, use ${pkg.name}@latest`,
      );
    return {
      importName,
      name: pkg.name,
      version: pkg.version ?? 'latest',
      resolveName: resolveName!,
    };
  };
}
export type PackageResolver = ReturnType<typeof createPackageResolver>;
