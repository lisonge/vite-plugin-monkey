import { Visitor, type ESTree } from 'vite';
import { visitPatternIdentifiers } from './scopes.ts';

interface ReferenceVisitor {
  readsOnly?: boolean;
  identifier(node: Extract<ESTree.Node, { type: 'Identifier' }>): void;
  member?(node: ESTree.MemberExpression): void;
}

/** Declaration sites, labels and non-computed keys are never variable references. */
export function visitReferences(
  ast: ESTree.Program,
  ignored: Set<ESTree.Node>,
  { readsOnly, identifier, member }: ReferenceVisitor,
) {
  const ignoreKey = (node: { computed: boolean; key: ESTree.Node }) => {
    if (!node.computed) ignored.add(node.key);
  };
  const ignoreWrite = (
    node: ESTree.AssignmentExpression | ESTree.AssignmentPattern,
  ) => {
    if (readsOnly) visitPatternIdentifiers(node.left, (id) => ignored.add(id));
  };
  new Visitor({
    Identifier(node) {
      if (!ignored.has(node)) identifier(node);
    },
    MemberExpression(node) {
      if (!node.computed) ignored.add(node.property);
      member?.(node);
    },
    AssignmentExpression: ignoreWrite,
    AssignmentPattern: ignoreWrite,
    Property(node) {
      if (node.key !== node.value) ignoreKey(node);
    },
    MethodDefinition: ignoreKey,
    PropertyDefinition: ignoreKey,
    ImportSpecifier(node) {
      ignored.add(node.imported);
    },
    ExportNamedDeclaration(node) {
      for (const specifier of node.specifiers) {
        ignored.add(specifier.exported);
        if (readsOnly || node.source) ignored.add(specifier.local);
      }
    },
    ExportAllDeclaration(node) {
      if (node.exported) ignored.add(node.exported);
    },
    LabeledStatement(node) {
      ignored.add(node.label);
    },
    BreakStatement(node) {
      if (node.label) ignored.add(node.label);
    },
    ContinueStatement(node) {
      if (node.label) ignored.add(node.label);
    },
    MetaProperty(node) {
      ignored.add(node.meta);
      ignored.add(node.property);
    },
  }).visit(ast);
}
