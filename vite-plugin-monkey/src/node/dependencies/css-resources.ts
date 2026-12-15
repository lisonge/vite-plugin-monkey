import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import { staticString } from '../ast/imports.ts';
import { cssModuleId } from '../runtime/css.ts';

/** Distinct emitted modules can read the same resource via aliases or lazy imports. */
export function createCssResources() {
  const names = new Set<string>();
  const shared = new Set<string>();
  return {
    add(name: string) {
      if (names.has(name)) shared.add(name);
      names.add(name);
    },
    inline(ast: ESTree.Program, result: MagicString) {
      if (names.size === shared.size) return;
      const binding = ast.body.find(
        (node) =>
          node.type === 'ImportDeclaration' &&
          node.source.value === cssModuleId,
      );
      if (binding?.type !== 'ImportDeclaration') return;
      const css = binding.specifiers[0]?.local.name;
      // Rolldown drops the declaration when nobody consumes the default export.
      for (const statement of ast.body) {
        const declaration =
          statement.type === 'VariableDeclaration' &&
          statement.declarations.length === 1
            ? statement.declarations[0]
            : undefined;
        const call =
          statement.type === 'ExpressionStatement'
            ? statement.expression
            : declaration?.init;
        if (call?.type !== 'CallExpression') continue;
        const {
          callee,
          arguments: [read, key],
        } = call;
        if (
          callee.type !== 'MemberExpression' ||
          callee.object.type !== 'Identifier' ||
          callee.object.name !== css ||
          callee.property.type !== 'Identifier' ||
          callee.property.name !== 'resource'
        )
          continue;
        const name = staticString(key);
        if (name === undefined || !names.has(name) || shared.has(name))
          continue;
        const text = `${result.slice(read.start, read.end)}(${JSON.stringify(name)})`;
        if (declaration) {
          if (declaration.id.type !== 'Identifier') continue;
          result.update(call.start, call.end, text);
          result.appendLeft(statement.end, `\n${css}(${declaration.id.name});`);
        } else {
          result.update(call.start, call.end, `${css}(${text})`);
        }
        names.delete(name);
      }
    },
    runtime() {
      if (!names.size) return;
      return { shared, allShared: shared.size === names.size };
    },
  };
}
