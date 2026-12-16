import { quoteString } from '../utils/code.ts';
import { staticString } from '../ast/imports.ts';
import MagicString from 'magic-string';
import { Visitor } from 'vite';
import type { ESTree } from 'vite';

export interface AssetMarker {
  encode(filename: string): string;
  contains(value: string): boolean;
  expression(
    value: string,
    resolve: (name: string, quote: string) => string,
    quote?: string,
  ): string;
}

export function createAssetMarker(name: string): AssetMarker {
  const start = `__monkey-${name}-start__`;
  const end = `__monkey-${name}-end__`;
  const pattern = new RegExp(start + '(.*?)' + end, 'g');
  return {
    encode: (filename) => start + Buffer.from(filename).toString('hex') + end,
    contains: (value) => value.includes(start),
    expression(value, resolve, quote = '"') {
      const parts: string[] = [];
      let offset = 0;
      for (const match of value.matchAll(pattern)) {
        const filename = Buffer.from(match[1], 'hex').toString();
        if (offset < match.index)
          parts.push(quoteString(value.slice(offset, match.index), quote));
        parts.push(resolve(filename, quote));
        offset = match.index + match[0].length;
      }
      if (!parts.length) return quoteString(value, quote);
      if (offset < value.length)
        parts.push(quoteString(value.slice(offset), quote));
      if (parts.length === 1) return parts[0];
      return '(' + parts.join('+') + ')';
    },
  };
}

export interface RewriteAssetMarkersOptions {
  marker: AssetMarker;
  resolve(name: string, quote: string): string;
  newExpression?(node: ESTree.NewExpression, result: MagicString): void;
}

export function isImportMetaUrl(node: ESTree.Node): boolean {
  if (
    node.type === 'BinaryExpression' &&
    node.operator === '+' &&
    staticString(node.left) === ''
  )
    return isImportMetaUrl(node.right);
  return (
    node.type === 'MemberExpression' &&
    node.object.type === 'MetaProperty' &&
    node.object.meta.name === 'import' &&
    (node.computed
      ? node.property.type === 'Literal' && node.property.value === 'url'
      : node.property.type === 'Identifier' && node.property.name === 'url')
  );
}

/** Share string-node rewriting while leaving host-specific syntax to its adapter. */
export function rewriteAssetMarkers(
  ast: ESTree.Program,
  code: string,
  { marker, resolve, newExpression }: RewriteAssetMarkersOptions,
  result = new MagicString(code),
): MagicString {
  new Visitor({
    'TemplateLiteral:exit'(node) {
      if (
        !node.quasis.some((part) =>
          marker.contains(part.value.cooked ?? part.value.raw),
        )
      )
        return;
      const parts: string[] = [];
      node.quasis.forEach((part, index) => {
        parts.push(
          marker.expression(part.value.cooked ?? part.value.raw, resolve),
        );
        const expression = node.expressions[index];
        if (expression)
          parts.push(
            '`${' + result.slice(expression.start, expression.end) + '}`',
          );
      });
      result.update(
        node.start,
        node.end,
        parts.length === 1 ? parts[0] : '(' + parts.join('+') + ')',
      );
    },
    Literal(node) {
      if (typeof node.value === 'string' && marker.contains(node.value))
        result.update(
          node.start,
          node.end,
          marker.expression(node.value, resolve, code[node.start]),
        );
    },
    'NewExpression:exit'(node) {
      const [url, base] = node.arguments;
      const value = staticString(url);
      // Resolved data/blob/resource URLs do not need a module URL as their base.
      if (
        node.callee.type === 'Identifier' &&
        node.callee.name === 'URL' &&
        node.arguments.length === 2 &&
        typeof value === 'string' &&
        (/^[a-z][a-z\d+.-]*:/i.test(value) || marker.contains(value)) &&
        isImportMetaUrl(base)
      )
        result.remove(url.end, node.end - 1);
      newExpression?.(node, result);
    },
  }).visit(ast);
  return result;
}
