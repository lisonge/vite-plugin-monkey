import fs from 'node:fs/promises';
import path from 'node:path';
import { createIdResolver, normalizePath, type Environment } from 'vite';
import type { PackageContext } from '../config/types.ts';
import { memoize } from './memoize.ts';
import { isOutside } from './files.ts';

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

async function readPackage(root: string): Promise<RawPackageJson | undefined> {
  const filename = path.join(root, 'package.json');
  try {
    return JSON.parse(await fs.readFile(filename, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error(`[plugin-monkey] Invalid JSON in ${filename}`, {
        cause: error,
      });
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
  }
}

type ReadPackage = typeof readPackage;

async function findPackage(dir: string, read: ReadPackage, name?: string) {
  while (true) {
    const root = name ? path.join(dir, 'node_modules', name) : dir;
    const pkg = await read(root);
    if (pkg) return { root, pkg };
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

export const getProjectPkg = async (root: string): Promise<PackageJson> => {
  const rawPkg = (await findPackage(path.resolve(root), readPackage))?.pkg;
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

export interface ResolvedPackage {
  root: string;
  pkg: PackageContext;
}

export function createPackageResolver(environment: Environment, entry: string) {
  const resolve = createIdResolver(environment.config);
  const read = memoize(readPackage);
  const fromFile = async (filename: string) => {
    // Ignore subdirectory package.json files such as preact/hooks/package.json.
    const root = packageRootFromPath(filename);
    const pkg = root && (await read(root));
    if (pkg) return { root, pkg };
  };
  return async (
    importName: string,
    cdnPath?: string,
  ): Promise<ResolvedPackage> => {
    const id = importName.split('?')[0];
    const aliased = (await resolve(environment, id, entry, true)) ?? id;
    const getInstalled = async () => {
      if (path.isAbsolute(aliased)) return fromFile(aliased);
      const name = aliased.match(/^(@[^/]+\/[^/]+|[^./@][^/:]*)/)?.[0];
      if (!name) return;
      return findPackage(
        environment.config.resolve.dedupe.includes(name)
          ? environment.config.root
          : path.dirname(entry),
        read,
        name,
      );
    };
    let installed;
    let resolveName = cdnPath;
    if (cdnPath !== undefined) {
      // A CDN file need not be exported, or even installed locally.
      installed = await getInstalled();
    } else {
      const resolved = await resolve(environment, id, entry);
      if (!resolved || !path.isAbsolute(resolved))
        throw new Error(
          `[plugin-monkey] Cannot resolve npm dependency ${importName} to a file`,
        );
      const filename = resolved.split('?')[0];
      installed = await fromFile(filename);
      if (!installed) {
        // Workspace packages may resolve through node_modules symlinks.
        installed = await getInstalled();
        if (installed) installed.root = await fs.realpath(installed.root);
      }
      if (installed) {
        const relative = path.relative(installed.root, filename);
        if (isOutside(relative)) installed = undefined;
        else resolveName = normalizePath(relative);
      }
    }
    if (!installed)
      throw new Error(
        `[plugin-monkey] Dependency ${importName} does not resolve to an installed npm package`,
      );
    const { root, pkg } = installed;
    if (!pkg.name)
      throw new Error(
        `[plugin-monkey] Missing npm package name for ${importName}`,
      );
    if (pkg.version === undefined)
      environment.logger.warn(
        `[plugin-monkey] not found module ${importName} version, use ${pkg.name}@latest`,
      );
    return {
      root,
      pkg: {
        importName,
        name: pkg.name,
        version: pkg.version ?? 'latest',
        resolveName: resolveName!,
      },
    };
  };
}
export type PackageResolver = ReturnType<typeof createPackageResolver>;
