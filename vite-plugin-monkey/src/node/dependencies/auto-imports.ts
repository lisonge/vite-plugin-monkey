import fs from 'node:fs/promises';
import MagicString from 'magic-string';
import { parseSync, Visitor, type ESTree, type Rolldown } from 'vite';
import { getProgramImportNodes } from '../ast/imports.ts';
import type { NormalizedConfig } from '../config/resolved.ts';
import { validateImportUrl } from '../config/validate.ts';
import { autoImportPrefix, resourceImportId } from './import-resource-id.ts';
import type { DependencyResolver } from './resolve.ts';

// A Blob has no CDN base URL. Count computed imports as well as literal ones.
export function isStandaloneModule(source: string) {
  const { program, errors } = parseSync('external.js', source, {
    sourceType: 'module',
  });
  if (errors.length) throw new Error(errors[0].message);
  if (
    program.body.some(
      (node) =>
        node.type === 'ImportDeclaration' ||
        node.type === 'ExportAllDeclaration' ||
        (node.type === 'ExportNamedDeclaration' && node.source),
    )
  )
    return false;
  let standalone = true;
  new Visitor({
    ImportExpression() {
      standalone = false;
    },
    MetaProperty(node) {
      if (node.meta.name === 'import') standalone = false;
    },
  }).visit(program);
  return standalone;
}

async function readModule(url: string, localFile?: string) {
  if (localFile) {
    try {
      return await fs.readFile(localFile, 'utf8');
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    }
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Inspect each retained URL once, preferring a local copy across aliases. */
export function createAutoImports(
  plugin: Rolldown.PluginContext,
  { externalImports }: NormalizedConfig,
  resolveDependency: DependencyResolver,
) {
  const edits = new Map<string, Array<(id: string) => void>>();
  function collect(ast: ESTree.Program, source: MagicString) {
    for (const { node, value } of getProgramImportNodes(ast, true)) {
      if (!value.startsWith(autoImportPrefix)) continue;
      const name = decodeURIComponent(value.slice(autoImportPrefix.length));
      const updates = edits.get(name) ?? [];
      updates.push((id) =>
        source.update(node.source.start, node.source.end, JSON.stringify(id)),
      );
      edits.set(name, updates);
    }
  }

  async function resolve(
    workers: Iterable<{ code: string }>,
    allowCache?: () => boolean,
  ) {
    const pending = new Map<{ code: string }, MagicString>();
    for (const worker of workers) {
      if (!worker.code.includes(autoImportPrefix)) continue;
      const source = new MagicString(worker.code);
      collect(plugin.parse(worker.code), source);
      pending.set(worker, source);
    }
    if (!edits.size) return;

    const groups = new Map<string, { localFile?: string; names: string[] }>();
    for (const name of edits.keys()) {
      const dependency = externalImports[name];
      if (dependency?.resource !== 'auto')
        throw new Error('[plugin-monkey] Unknown automatic import: ' + name);
      const { url, localFile } = await resolveDependency(name, dependency.url);
      validateImportUrl(url);
      const group = groups.get(url);
      if (group) {
        group.localFile ??= localFile;
        group.names.push(name);
      } else groups.set(url, { localFile, names: [name] });
    }
    const standalone = new Set<string>();
    await Promise.all(
      Array.from(groups, async ([url, { localFile, names }]) => {
        if (localFile) plugin.addWatchFile(localFile);
        try {
          if (isStandaloneModule(await readModule(url, localFile)))
            standalone.add(url);
        } catch (error) {
          plugin.warn(
            `[plugin-monkey] Cannot inspect ${names.join(', ')} for resource: 'auto' (${error instanceof Error ? error.message : error}). Using native import.`,
          );
        }
      }),
    );
    if (standalone.size && allowCache && !allowCache()) standalone.clear();
    for (const [url, { names }] of groups) {
      for (const name of names) {
        const id = standalone.has(url) ? resourceImportId(name, url) : url;
        for (const update of edits.get(name)!) update(id);
      }
    }
    for (const [worker, source] of pending) worker.code = source.toString();
  }

  return { collect, resolve };
}
export type AutoImports = ReturnType<typeof createAutoImports>;
