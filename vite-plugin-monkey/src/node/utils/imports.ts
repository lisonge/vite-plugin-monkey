import { Visitor, type ESTree } from 'vite';
import { isResourceImport } from '../dependencies/import-resource-id.ts';
export const staticImportSpecifier = (source: ESTree.Node | undefined) => {
  const value =
    source?.type === 'Literal'
      ? source.value
      : source?.type === 'TemplateLiteral' && !source.expressions.length
        ? source.quasis[0].value.cooked
        : undefined;
  return typeof value === 'string' ? value : undefined;
};

export const isNativeImport = (specifier: string | undefined) =>
  specifier !== undefined &&
  (/^https?:\/\//i.test(specifier) || isResourceImport(specifier));
export interface ImportNodeItem {
  node:
    | ESTree.ImportExpression
    | ESTree.ImportDeclaration
    | (ESTree.ExportNamedDeclaration & { source: ESTree.StringLiteral })
    | ESTree.ExportAllDeclaration;
  value: string;
}

export const getProgramImportNodes = (
  program: ESTree.Program,
  includeExports = false,
): ImportNodeItem[] => {
  const nodes: ImportNodeItem[] = [];
  const collect = (node: ImportNodeItem['node']) => {
    const value = staticImportSpecifier(node.source);
    if (typeof value === 'string' && value) nodes.push({ node, value });
  };
  new Visitor({
    'ImportDeclaration:exit': collect,
    'ImportExpression:exit': collect,
    'ExportNamedDeclaration:exit'(node) {
      if (includeExports && node.source)
        collect(
          node as ESTree.ExportNamedDeclaration & {
            source: ESTree.StringLiteral;
          },
        );
    },
    'ExportAllDeclaration:exit'(node) {
      if (includeExports) collect(node);
    },
  }).visit(program);
  return nodes;
};
