import { Visitor, type ESTree } from 'vite';
import { staticString } from '../ast/imports.ts';
import { visitReferences } from '../ast/references.ts';
import { createScopes, type Binding } from '../ast/scopes.ts';
import { gmNamespaceKeys, userWindowId } from './names.ts';

const namespaceByKey = new Map(
  [...gmNamespaceKeys].map(([name, key]) => [key, name]),
);

function propertyName(key: ESTree.Node, computed: boolean) {
  return !computed && key.type === 'Identifier' ? key.name : staticString(key);
}

export function isWindow(
  name: string | undefined,
): name is 'userWindow' | 'window' {
  return name === 'userWindow' || name === 'window';
}

export function visitApiReferences(
  program: ESTree.Program,
  visitor: {
    identifier(name: string): void;
    member(object: string, property: string | undefined): void;
  },
) {
  const { getBinding, declarations } = createScopes(program);
  type ResolveObject = (seen?: Set<Binding>) => string | undefined;
  const namespaces = new Map<Binding, ResolveObject>();
  const reads: { object: ResolveObject; key: string | undefined }[] = [];
  function destructure(pattern: ESTree.Node, object: ResolveObject) {
    if (pattern.type !== 'ObjectPattern') return;
    for (const property of pattern.properties) {
      if (property.type !== 'Property') continue;
      const key = propertyName(property.key, property.computed);
      // A function can destructure an alias declared later in the module.
      reads.push({ object, key });
      // Only a namespace keeps its identity through destructuring. A method
      // such as getValue must not itself be treated as the GM object.
      if (!key) continue;
      const marker = namespaceByKey.get(key);
      if (!marker && key !== 'GM') continue;
      const namespace: ResolveObject = (seen) =>
        marker ?? (isWindow(object(seen)) ? 'GM' : undefined);
      const target =
        property.value.type === 'AssignmentPattern'
          ? property.value.left
          : property.value;
      if (target.type === 'Identifier') {
        const binding = getBinding(target);
        if (binding) namespaces.set(binding, namespace);
      } else destructure(target, namespace);
    }
  }
  // Rolldown hoists declarations out of lazy module initializers. Follow the
  // guarded GM bindings assigned inside them, including renamed client exports.
  new Visitor({
    VariableDeclarator({ id, init }) {
      if (id.type === 'ObjectPattern' && init)
        destructure(id, (seen) => resolve(init, seen));
    },
    AssignmentExpression(node) {
      if (node.operator !== '=') return;
      if (node.left.type === 'ObjectPattern')
        return destructure(node.left, (seen) => resolve(node.right, seen));
      if (node.left.type !== 'Identifier') return;
      const binding = getBinding(node.left);
      if (!binding || binding.value || namespaces.has(binding)) return;
      const api = resolve(node.right);
      if (api === 'GM' || isWindow(api)) namespaces.set(binding, () => api);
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
          return source === '$' || source === userWindowId ? name : undefined;
        }
        return (
          namespaces.get(binding)?.(seen) ??
          (binding.value ? resolve(binding.value, seen) : undefined)
        );
      }
      return node.name;
    }
    if (node.type === 'ChainExpression') return resolve(node.expression, seen);
    if (
      node.type === 'MemberExpression' &&
      propertyName(node.property, node.computed) === 'GM' &&
      isWindow(resolve(node.object, seen))
    )
      return 'GM';
    // Pure guarded globals from the $ runtime may be inlined or renamed by Rolldown.
    if (
      node.type === 'CallExpression' &&
      node.arguments.length === 0 &&
      node.callee.type === 'ArrowFunctionExpression' &&
      !node.callee.async
    )
      return resolve(node.callee.body, seen);
    if (
      node.type === 'ConditionalExpression' &&
      node.test.type === 'BinaryExpression' &&
      node.consequent.type === 'Identifier'
    ) {
      // The typeof guard can appear on either side of the comparison.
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
  for (const { object, key } of reads) {
    const name = object();
    if (name) visitor.member(name, key);
  }
  visitReferences(program, declarations, {
    readsOnly: true,
    identifier(node) {
      const name = resolve(node);
      if (name) visitor.identifier(name);
    },
    member(node) {
      const object = resolve(node.object);
      if (object)
        visitor.member(object, propertyName(node.property, node.computed));
    },
  });
}
