import { createApiResolver, visitPatternIdentifiers } from './bindings.ts';
import { Visitor, type ESTree } from 'vite';
import type { Rolldown } from 'vite';
import { grantNames, gmIdentifiers } from './names.ts';
import path from 'node:path';

const identifiers = new Set<string>(
  grantNames.filter((name) => !name.includes('.')),
);
const members = new Set<string>(
  grantNames.filter((name) => name.includes('.')),
);

export const collectGrant = (
  context: Rolldown.PluginContext,
  chunks: Rolldown.OutputChunk[],
  injectCssCode: string | undefined,
  allowDynamic = false,
): Set<string> => {
  const codes = new Map<string, { filename: string; ast?: ESTree.Program }>();
  const parse = (code: string) =>
    context.parse(code, { preserveParens: false });
  const exportedApis = new Map<string, Map<string, string>>();
  const apiNames = new Set<string>([
    'GM',
    'userWindow',
    'unsafeWindow',
    ...gmIdentifiers,
  ]);
  if (injectCssCode) codes.set(injectCssCode, { filename: '' });
  for (const chunk of chunks) {
    const filename = chunk.fileName;
    // https://github.com/lisonge/vite-plugin-monkey/issues/166
    for (const { code } of Object.values(chunk.modules))
      if (code) codes.set(code, { filename });
    const ast = parse(chunk.code);
    codes.set(chunk.code, { filename, ast });
    // Preserve the identity of guarded $ exports when Vite puts them in a separate chunk.
    const declarations = ast.body.filter(
      (node) => node.type === 'ExportNamedDeclaration',
    );
    if (!declarations.length) continue;
    const { resolve } = createApiResolver(ast);
    const exports = new Map<string, string>();
    for (const statement of declarations) {
      if (statement.source) continue;
      for (const specifier of statement.specifiers) {
        const api = resolve(specifier.local);
        if (api && apiNames.has(api))
          exports.set(
            specifier.exported.type === 'Identifier'
              ? specifier.exported.name
              : String(specifier.exported.value),
            api,
          );
      }
    }
    exportedApis.set(filename, exports);
  }
  const usedGm = new Set<string>();
  for (const [code, { filename, ast = parse(code) }] of codes) {
    if (!code.trim()) continue;
    const { resolve: resolveApi, declarations: ignoredIdentifiers } =
      createApiResolver(ast, (source, name) => {
        const target = source.startsWith('.')
          ? path.posix.normalize(
              path.posix.join(path.posix.dirname(filename), source),
            )
          : source;
        return exportedApis.get(target)?.get(name);
      });
    const ignorePattern = (node: ESTree.Node) =>
      visitPatternIdentifiers(node, (identifier) =>
        ignoredIdentifiers.add(identifier),
      );
    const ignoreKey = (node: { computed: boolean; key: ESTree.Node }) => {
      if (!node.computed) ignoredIdentifiers.add(node.key);
    };
    new Visitor({
      AssignmentExpression(node) {
        ignorePattern(node.left);
      },
      AssignmentPattern(node) {
        ignorePattern(node.left);
      },
      ImportSpecifier(node) {
        ignoredIdentifiers.add(node.local);
        ignoredIdentifiers.add(node.imported);
      },
      ExportSpecifier(node) {
        ignoredIdentifiers.add(node.local);
        ignoredIdentifiers.add(node.exported);
      },
      Property(node) {
        if (node.key !== node.value) ignoreKey(node);
      },
      MethodDefinition: ignoreKey,
      PropertyDefinition: ignoreKey,
      LabeledStatement(node) {
        ignoredIdentifiers.add(node.label);
      },
      BreakStatement(node) {
        if (node.label) ignoredIdentifiers.add(node.label);
      },
      ContinueStatement(node) {
        if (node.label) ignoredIdentifiers.add(node.label);
      },
      MetaProperty(node) {
        ignoredIdentifiers.add(node.meta);
        ignoredIdentifiers.add(node.property);
      },
      MemberExpression(node) {
        if (!node.computed) ignoredIdentifiers.add(node.property);
        const object = resolveApi(node.object);
        if (!object) return;
        const property =
          !node.computed && node.property.type === 'Identifier'
            ? node.property.name
            : node.computed &&
                node.property.type === 'Literal' &&
                typeof node.property.value === 'string'
              ? node.property.value
              : undefined;
        if (!property) {
          if (!allowDynamic && ['GM', 'userWindow'].includes(object))
            throw new Error(
              '[plugin-monkey] Cannot detect permissions for dynamic API access. Set userscript.grant to a callback or an explicit grant array.',
            );
          return;
        }
        if (object === 'userWindow' && identifiers.has(property)) {
          usedGm.add(property);
          return;
        }
        const namespace = object === 'userWindow' ? 'window' : object;
        const name = namespace + '.' + property;
        if (members.has(name)) usedGm.add(name);
      },
      Identifier(node) {
        // only one layer
        if (!ignoredIdentifiers.has(node)) {
          const name = resolveApi(node);
          if (name && identifiers.has(name)) usedGm.add(name);
        }
      },
    }).visit(ast);
    if (usedGm.size === grantNames.length) break;
  }
  return usedGm;
};
