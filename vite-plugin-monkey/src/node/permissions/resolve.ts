import { Visitor, type ESTree } from 'vite';
import { createScopes, type Binding } from '../ast/scopes.ts';
import { gmNamespaceKeys } from './names.ts';

export function createApiResolver(program: ESTree.Program) {
  const { getBinding, declarations } = createScopes(program);
  // Rolldown hoists declarations out of lazy module initializers. Follow the
  // guarded GM bindings assigned inside them, including renamed client exports.
  new Visitor({
    AssignmentExpression(node) {
      if (node.operator !== '=' || node.left.type !== 'Identifier') return;
      const binding = getBinding(node.left);
      if (!binding || binding.value) return;
      const api = resolve(node.right);
      if (api === 'GM' || api === 'userWindow' || api === 'window')
        binding.value = node.right;
    },
  }).visit(program);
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
          return source === '$' ? name : undefined;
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
      node.consequent.type === 'Identifier'
    ) {
      // Terser can move the typeof guard to the right of the comparison.
      const guard =
        node.test.left.type === 'UnaryExpression'
          ? node.test.left
          : node.test.right;
      if (
        guard.type === 'UnaryExpression' &&
        guard.operator === 'typeof' &&
        guard.argument.type === 'Identifier' &&
        guard.argument.name === node.consequent.name
      )
        return resolve(node.consequent, seen);
    }
  }
  return { resolve, declarations };
}
