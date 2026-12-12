import MagicString from 'magic-string';
import { Visitor, type ESTree } from 'vite';
import { createScopes } from '../permissions/bindings.ts';
import { nativeGlobalsId, nativeGlobalsBootstrapId } from './config.ts';

export function nativeGlobalsFilter(names: readonly string[]) {
  const alternatives = names
    .map((name) => name.replace(/\$/g, '\\$'))
    .join('|');
  // Configured names are ASCII identifiers; $ is also an identifier character.
  return new RegExp(`(?:^|[^\\w$])(?:${alternatives})(?![\\w$])`);
}

export function referencedNativeGlobals(
  ast: ESTree.Program,
  names: readonly string[],
) {
  const { getBinding, declarations: ignored } = createScopes(ast);
  const used = new Set<string>();
  const ignoreKey = (node: { computed: boolean; key: ESTree.Node }) => {
    if (!node.computed) ignored.add(node.key);
  };
  new Visitor({
    Identifier(node) {
      if (names.includes(node.name) && !ignored.has(node) && !getBinding(node))
        used.add(node.name);
    },
    MemberExpression(node) {
      if (!node.computed) ignored.add(node.property);
    },
    Property(node) {
      if (!node.shorthand) ignoreKey(node);
    },
    MethodDefinition: ignoreKey,
    PropertyDefinition: ignoreKey,
    ImportSpecifier(node) {
      ignored.add(node.imported);
    },
    ExportNamedDeclaration(node) {
      for (const specifier of node.specifiers) {
        ignored.add(specifier.exported);
        if (node.source) ignored.add(specifier.local);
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
  return used;
}

export function injectNativeGlobals(
  code: string,
  ast: ESTree.Program,
  names: readonly string[],
  source = nativeGlobalsId,
  commonjs?: boolean,
) {
  const detectCommonJs =
    commonjs === undefined &&
    !ast.body.some((node) => /^(Import|Export)/.test(node.type));
  const used = referencedNativeGlobals(
    ast,
    detectCommonJs ? [...names, 'module', 'exports'] : names,
  );
  const imports = names.filter((name) => used.has(name));
  if (!imports.length) return;
  commonjs ??= detectCommonJs && (used.has('module') || used.has('exports'));
  // require() retains the entire namespace. Re-export only this module's names.
  if (commonjs && source === nativeGlobalsBootstrapId)
    source = nativeGlobalsId + '?' + imports.join(',');
  const result = new MagicString(code);
  const start = code.startsWith('#!') ? code.indexOf('\n') + 1 : 0;
  result.appendLeft(
    start,
    commonjs
      ? `const { ${imports.join(', ')} } = require(${JSON.stringify(source)});\n`
      : `import { ${imports.join(', ')} } from ${JSON.stringify(source)};\n`,
  );
  return { code: result.toString(), map: result.generateMap({ hires: true }) };
}
