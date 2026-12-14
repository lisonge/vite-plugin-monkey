import fs from 'node:fs/promises';

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies: Record<string, string>;
}

const plugin = JSON.parse(
  await fs.readFile(
    new URL('../../vite-plugin-monkey/package.json', import.meta.url),
    'utf8',
  ),
);
const versions = new Map<string, Promise<string>>();

async function latest(name: string, major?: number): Promise<string> {
  if (name === 'vite-plugin-monkey') return plugin.version;
  const url = 'https://registry.npmjs.org/' + name + (major ? '' : '/latest');
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Failed to fetch ${name} (${response.status})`);
  const pkg = await response.json();
  if (!major) return pkg.version;
  const matches = Object.keys(pkg.versions)
    .filter((v) => v.startsWith(major + '.') && /^\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  if (!matches.length)
    throw new Error(`No stable version for ${name}@${major}`);
  return matches[0];
}

const root = new URL('../', import.meta.url);
const manifests = (await fs.readdir(root))
  .filter((name) => name.startsWith('template-'))
  .map((name) => name + '/package.json');
manifests.push('src/react-swc.json');
await Promise.all(
  manifests.map(async (manifest) => {
    const file = new URL(manifest, root);
    const text = await fs.readFile(file, 'utf8');
    const pkg: PackageJson = JSON.parse(text);
    for (const deps of [pkg.dependencies, pkg.devDependencies]) {
      if (!deps) continue;
      await Promise.all(
        Object.keys(deps).map(async (name) => {
          // vite-plugin-solid 2 requires Solid 1. svelte-check 4 excludes TypeScript 7.0.
          const major =
            name === 'solid-js'
              ? 1
              : name === 'typescript' && pkg.devDependencies['svelte-check']
                ? 6
                : undefined;
          const key = name + '@' + (major ?? 'latest');
          if (!versions.has(key)) versions.set(key, latest(name, major));
          deps[name] = '^' + (await versions.get(key));
        }),
      );
    }
    const updated = JSON.stringify(pkg, null, 2) + '\n';
    if (updated !== text) {
      await fs.writeFile(file, updated);
      console.log('Updated', manifest);
    }
  }),
);
