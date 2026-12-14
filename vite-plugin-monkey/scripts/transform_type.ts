import ts from 'typescript';
import fs from 'node:fs/promises';
import url from 'node:url';
import path from 'node:path';
import prettier from 'prettier';

console.log(`[script] transform start`);

const relativeFp = (p: string) => {
  return url.fileURLToPath(new URL(p, import.meta.url));
};

const format = (s = '') => {
  return prettier.format(s, {
    parser: 'babel-ts',
  });
};

const fp = relativeFp('../dist/client/index.d.ts');

const code = await fs.readFile(fp, 'utf-8');

const source = ts.createSourceFile(
  path.basename(fp),
  code,
  ts.ScriptTarget.Latest,
);

const nodeToString = (() => {
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
  return (node: ts.Node | string) => {
    if (typeof node == 'string') return node;
    return printer.printNode(ts.EmitHint.Unspecified, node, source);
  };
})();

const clientNodeList: (ts.Node | string)[] = [];

ts.forEachChild(source, (node) => {
  const commentRanges = ts.getLeadingCommentRanges(code, node.pos) ?? [];

  if (ts.isVariableStatement(node)) {
    clientNodeList.push(
      ...commentRanges.map((r) => code.substring(r.pos, r.end)),
    );
    clientNodeList.push(node.declarationList, '\n');
  } else {
    clientNodeList.push(node, '\n');
  }
});

const clientDtsCode = `
/**
 * GM API module resolved by vite-plugin-monkey
 */
declare module '$' {

${clientNodeList.map((n) => nodeToString(n)).join('\n')}

}`;
await fs.writeFile(relativeFp('../client.d.ts'), await format(clientDtsCode));
console.log(`[script] transform ./dist/client/index.d.ts to ./client.d.ts`);

// Resolve public names such as `sandbox as userWindow` from the bundled declarations.
const exportedNames = new Map<string, string>();
for (const node of source.statements) {
  if (
    ts.isExportDeclaration(node) &&
    node.exportClause &&
    ts.isNamedExports(node.exportClause)
  ) {
    for (const specifier of node.exportClause.elements)
      exportedNames.set(
        (specifier.propertyName ?? specifier.name).text,
        specifier.name.text,
      );
  }
}

// Keep supporting types private. Loading the '$' module here would also offer
// auto-import completions for every global binding.
const privateNodes: ts.Node[] = [];
const globals: ts.VariableStatement[] = [];
for (const node of source.statements) {
  if (ts.isExportDeclaration(node)) continue;
  if (!ts.isVariableStatement(node)) {
    privateNodes.push(node);
    continue;
  }
  for (const declaration of node.declarationList.declarations) {
    const name =
      ts.isIdentifier(declaration.name) &&
      exportedNames.get(declaration.name.text);
    const binding = name
      ? ts.factory.updateVariableDeclaration(
          declaration,
          ts.factory.createIdentifier(name),
          declaration.exclamationToken,
          declaration.type,
          declaration.initializer,
        )
      : declaration;
    const statement = ts.factory.updateVariableStatement(
      node,
      name ? undefined : node.modifiers,
      ts.factory.updateVariableDeclarationList(node.declarationList, [binding]),
    );
    (name ? globals : privateNodes).push(statement);
  }
}
const globalDtsCode = await format(`
export {};

${privateNodes.map(nodeToString).join('\n')}

declare global {
${globals.map(nodeToString).join('\n')}
}
`);
await fs.writeFile(relativeFp('../global.d.ts'), globalDtsCode);
console.log(`[script] transform ./dist/client/index.d.ts to ./global.d.ts`);

console.log(`[script] transform end`);
