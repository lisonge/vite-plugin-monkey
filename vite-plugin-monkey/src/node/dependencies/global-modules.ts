import { normalizePath, type Rolldown } from 'vite';
import type { NormalizedConfig } from '../config/resolved.ts';
import { resolveDependency } from './resolve.ts';
import { createPackageResolver } from '../utils/pkg.ts';

export async function resolveGlobals(
  plugin: Rolldown.PluginContext,
  { externalGlobals, entry }: NormalizedConfig,
) {
  const bindings: Record<string, string> = Object.create(null);
  const requireUrls: string[] = [];
  const dependencies = Object.entries(externalGlobals);
  if (dependencies.length) {
    const used = new Set(Array.from(plugin.getModuleIds(), normalizePath));
    const resolvePackage = createPackageResolver(plugin.environment, entry);
    for (const [importName, { name, url }] of dependencies) {
      if (!used.has(importName)) continue;
      bindings[importName] = name;
      const packages = new Map();
      for (const item of Array.isArray(url) ? url : [url])
        requireUrls.push(
          (await resolveDependency(resolvePackage, importName, item, packages))
            .url,
        );
    }
  }
  return { bindings, requireUrls };
}
