import type MagicString from 'magic-string';
import { Visitor, type ESTree } from 'vite';
import { staticString } from '../ast/imports.ts';
import { cssModuleId, cssResourceModuleId } from '../runtime/css.ts';
import {
  resourceReadId,
  inlineResourceReads,
  type ResourceReads,
} from './resource-modules.ts';
import { createNameAllocator } from '../ast/names.ts';
import { createInjector } from '../modules/injector.ts';
import { visitReferences } from '../ast/references.ts';
import { createScopes, type Binding } from '../ast/scopes.ts';

/** Resolve resource and CSS reads in the tree-shaken entry. */
export function prepareResourceCalls(ast: ESTree.Program, result: MagicString) {
  let css: string | undefined;
  let readImport: ESTree.ImportDeclaration | undefined;
  let resourceImport: ESTree.ImportDeclaration | undefined;
  for (const node of ast.body) {
    if (node.type !== 'ImportDeclaration') continue;
    if (node.source.value === resourceReadId) readImport = node;
    if (node.source.value === cssModuleId) css = node.specifiers[0].local.name;
    if (node.source.value === cssResourceModuleId) resourceImport = node;
  }
  if (!css && !resourceImport && !readImport) return;
  const { getBinding, declarations } = createScopes(ast);
  const reads = new Map<string, ResourceReads>();
  const calls = new Map<number | string, ESTree.CallExpression[]>();
  new Visitor({
    CallExpression(node) {
      const {
        callee,
        arguments: [first, second],
      } = node;
      if (callee.type !== 'Identifier') return;
      const imported = getBinding(callee)?.imported;
      if (!imported) return;
      const { source } = imported;
      if (source === resourceReadId) {
        const key = staticString(first)!;
        const pair = reads.get(key) ?? {};
        if (imported.name === 'lazy') pair.lazy = node;
        else pair.eager = node;
        reads.set(key, pair);
        return;
      }
      let id: number | string | undefined;
      if (source === cssResourceModuleId) id = staticString(first);
      else if (
        source === cssModuleId &&
        second?.type === 'Literal' &&
        typeof second.value === 'number'
      )
        id = second.value;
      if (id === undefined) return;
      const items = calls.get(id) ?? [];
      items.push(node);
      calls.set(id, items);
    },
  }).visit(ast);

  if (readImport) {
    result.remove(readImport.start, readImport.end);
    inlineResourceReads(ast, result, reads.values());
  }
  if (!css && !resourceImport) return;
  const top = new Map<ESTree.Node, ESTree.Statement>();
  for (const statement of ast.body) {
    if (statement.type === 'ExpressionStatement')
      top.set(statement.expression, statement);
    if (
      statement.type === 'VariableDeclaration' &&
      statement.declarations.length === 1
    ) {
      const { init, id } = statement.declarations[0];
      if (init && id.type === 'Identifier') top.set(init, statement);
    }
  }
  const removedReads = new Set<ESTree.Node>();
  const readers = new Set<Binding>();
  let ids = false;
  let resources = false;
  let shared = false;
  for (const [id, items] of calls) {
    const [call] = items;
    const statement = items.length === 1 && top.get(call);
    if (typeof id === 'number') {
      const [value, key] = call.arguments;
      if (statement) result.remove(value.end, key.end);
      else ids = true;
      continue;
    }
    // Single static resources need no loader or cache.
    const reader = call.arguments[1];
    if (statement && reader) {
      if (!css) {
        const injector = createInjector(createNameAllocator(ast));
        css = injector.use(cssModuleId, '_css');
        result.prepend(injector.imports());
      }
      const read = result.slice(reader.start, reader.end);
      const text = `(${read})(${JSON.stringify(id)})`;
      if (statement.type === 'VariableDeclaration') {
        const variable = statement.declarations[0].id;
        result.update(call.start, call.end, text);
        result.appendLeft(
          statement.end,
          `\n${css}(${result.slice(variable.start, variable.end)});`,
        );
      } else result.update(call.start, call.end, `${css}(${text})`);
      continue;
    }
    resources = true;
    if (items.length > 1) shared = true;
    for (const item of items) {
      const [name, read] = item.arguments;
      if (!read) continue;
      result.remove(name.end, read.end);
      if (read.type !== 'Identifier') continue;
      const binding = getBinding(read);
      if (binding?.value && top.has(binding.value)) {
        removedReads.add(read);
        readers.add(binding);
      }
    }
  }
  // Rolldown may have hoisted the $ reader for multiple static aliases.
  // Keep it if another resource or the entry still uses it.
  if (readers.size) {
    visitReferences(ast, declarations, {
      identifier(node) {
        if (removedReads.has(node)) return;
        const reader = getBinding(node);
        if (reader) readers.delete(reader);
      },
    });
    for (const reader of readers) {
      const statement = top.get(reader.value!)!;
      result.remove(statement.start, statement.end);
    }
  }
  if (resourceImport && !resources)
    result.remove(resourceImport.start, resourceImport.end);
  return { local: !!css, ids, resources, shared };
}
