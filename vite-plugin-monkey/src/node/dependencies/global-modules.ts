import { normalizePath, type Rolldown } from 'vite';
import type { NormalizedConfig } from '../config/resolved.ts';
import { getDependencyResolver } from './resolve.ts';

export async function resolveGlobals(
  plugin: Rolldown.PluginContext,
  { externalGlobals, entry }: NormalizedConfig,
) {
  const bindings: Record<string, string> = Object.create(null);
  const requireUrls: string[] = [];
  const dependencies = Object.entries(externalGlobals);
  if (dependencies.length) {
    const used = new Set(Array.from(plugin.getModuleIds(), normalizePath));
    const resolve = getDependencyResolver(plugin.environment, entry);
    for (const [importName, { name, url }] of dependencies) {
      if (!used.has(importName)) continue;
      bindings[importName] = name;
      for (const item of Array.isArray(url) ? url : [url])
        requireUrls.push((await resolve(importName, item)).url);
    }
  }
  return { bindings, requireUrls };
}
