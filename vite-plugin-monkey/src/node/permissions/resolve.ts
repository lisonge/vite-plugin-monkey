import type { ESTree } from 'vite';
import { createScopes, type Binding } from '../ast/scopes.ts';
import { gmNamespaceKeys } from './names.ts';

export function createApiResolver(
  program: ESTree.Program,
  resolveImport?: (source: string, name: string) => string | undefined,
) {
  const { getBinding, declarations } = createScopes(program);
  function resolve(
    node: ESTree.Node,
    seen = new Set<Binding>(),
  ): string | undefined {
    if (node.type === 'Identifier') {
      const binding = getBinding(node);
      if (binding) {
        if (seen.has(binding)) return;
        seen.add(binding);
        if (binding.imported) {
          const { source, name } = binding.imported;
          return source === '$' ? name : resolveImport?.(source, name);
        }
        if (binding.key)
          for (const [name, key] of gmNamespaceKeys)
            if (binding.key === key) return name;
        return binding.value ? resolve(binding.value, seen) : undefined;
      }
      return node.name;
    }
    // Pure guarded globals from the $ runtime may be inlined or renamed by Rolldown.
    if (
      node.type === 'CallExpression' &&
      node.arguments.length === 0 &&
      node.callee.type === 'ArrowFunctionExpression'
    ) {
      const body = node.callee.body;
      if (body.type === 'ConditionalExpression') return resolve(body, seen);
      if (body.type === 'Identifier' && resolve(body, seen) === 'window')
        return 'userWindow';
    }
    if (
      node.type === 'ConditionalExpression' &&
      node.test.type === 'BinaryExpression' &&
      node.test.left.type === 'UnaryExpression' &&
      node.test.left.operator === 'typeof' &&
      node.test.left.argument.type === 'Identifier' &&
      node.consequent.type === 'Identifier' &&
      node.consequent.name === node.test.left.argument.name
    )
      return resolve(node.consequent, seen);
  }
  return { resolve, declarations };
}
