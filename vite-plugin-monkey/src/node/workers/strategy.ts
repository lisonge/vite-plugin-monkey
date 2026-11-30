import type { Rolldown } from 'vite';
import { getProgramImportNodes } from '../utils/imports.ts';
import { isResourceImport } from '../dependencies/import-resource-id.ts';

export type WorkerStrategy =
  | { kind: 'native'; inline: boolean }
  | {
      kind: 'registry';
      reason: 'multiple-chunks' | 'unresolved-import';
    };

/** Decide execution once, independently of inline/resource transport. */
export function selectWorkerStrategy(
  context: Rolldown.PluginContext,
  chunks: Rolldown.OutputChunk[],
  hasAssets: boolean,
): WorkerStrategy {
  if (chunks.length !== 1)
    return { kind: 'registry', reason: 'multiple-chunks' };
  let cached = false;
  let linked = false;
  for (const { node, value } of getProgramImportNodes(
    context.parse(chunks[0].code),
    true,
  )) {
    if (node.type !== 'ImportExpression') linked = true;
    if (isResourceImport(value)) cached = true;
    else if (!/^(?:https?:|data:|blob:)/i.test(value))
      return { kind: 'registry', reason: 'unresolved-import' };
  }
  // Retain the existing startup behavior of Vite's standalone inline wrapper.
  // Entries newly eligible for native ESM still use the startup bridge.
  return {
    kind: 'native',
    inline:
      !hasAssets &&
      !cached &&
      !linked &&
      !chunks[0].imports.length &&
      !chunks[0].dynamicImports.length,
  };
}
