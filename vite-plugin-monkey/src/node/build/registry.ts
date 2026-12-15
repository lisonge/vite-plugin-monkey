import assert from 'node:assert/strict';
import path from 'node:path';
import { bundleModules } from '../modules/bundle.ts';
import { chunkModuleId } from '../modules/compile.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { runtimeAliases } from '../modules/names.ts';
import type { ModuleSource } from '../modules/transform.ts';
import type { PreparedBuild } from './prepare.ts';

function shortVirtualId(id: string) {
  // Rolldown exposes the resolved ID, including the NUL delimiters of resources.
  const source = id.replace(/^\0|\0$/g, '');
  if (source.startsWith('virtual:monkey-'))
    return 'virtual:' + source.slice('virtual:monkey-'.length);
  const style = /\.__monkey-(css|style)$/.exec(id);
  if (style) return `virtual:${style[1]}:${path.posix.basename(id, style[0])}`;
}

function registryAliases(
  input: PreparedBuild,
  globals: Readonly<Record<string, string>>,
) {
  const aliases = new Map<string, string>();
  const used = new Set(Object.keys(globals));
  const add = (id: string, base: string | undefined) => {
    if (!base) return;
    const shortId = getSafeIdentifier(base, used, undefined, true);
    used.add(shortId);
    aliases.set(id, shortId);
  };
  for (const id of Object.keys(globals)) add(id, runtimeAliases.get(id));
  for (const id of input.runtimeBindings.keys()) add(id, shortVirtualId(id));
  for (const id of input.virtualModules.keys()) add(id, shortVirtualId(id));
  for (const [name, { chunk }] of input.outputModules) {
    // Shared chunks may have no facade. Never rename a mixed chunk.
    if (chunk.moduleIds.length === 1)
      add(chunkModuleId(name), shortVirtualId(chunk.moduleIds[0]));
  }
  return aliases;
}

export async function renderRegistry(
  input: PreparedBuild,
  sources: Map<string, ModuleSource>,
  globals: Readonly<Record<string, string>>,
): Promise<string> {
  for (const [id, code] of input.virtualModules) sources.set(id, code);
  const entry = input.firstEntryChunk;
  assert.ok(entry, 'Expected a userscript entry chunk');
  const imports = input.entryDependencies.map((id) => {
    const specifier = input.virtualModules.has(id)
      ? id
      : './' + path.posix.relative(path.posix.dirname(entry.fileName), id);
    return `import ${JSON.stringify(specifier)};`;
  });
  if (imports.length)
    sources.set(entry.fileName, [...imports, entry.code].join('\n'));
  return bundleModules(
    sources,
    entry.fileName,
    globals,
    registryAliases(input, globals),
    input.runtimeBindings,
  );
}
