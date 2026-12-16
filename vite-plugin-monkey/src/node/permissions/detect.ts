import { createApiResolver } from './resolve.ts';
import { visitReferences } from '../ast/references.ts';
import type { Rolldown } from 'vite';
import { grantNames } from './names.ts';

// An escaped spelling can hide any API name.
const apiPattern = /GM|[wW]indow|\\/;
const identifiers = new Set<string>(
  grantNames.filter((name) => !name.includes('.')),
);
const members = new Set<string>(
  grantNames.filter((name) => name.includes('.')),
);

export const collectGrant = (
  context: Rolldown.PluginContext,
  chunk: Rolldown.OutputChunk,
  injectCssCode: string | undefined,
  allowDynamic = false,
): Set<string> => {
  const codes = new Set([chunk.code]);
  if (injectCssCode) codes.add(injectCssCode);
  // https://github.com/lisonge/vite-plugin-monkey/issues/166
  for (const { code } of Object.values(chunk.modules))
    if (code) codes.add(code);
  const usedGm = new Set<string>();
  for (const code of codes) {
    if (!apiPattern.test(code)) continue;
    const ast = context.parse(code, { preserveParens: false });
    const { resolve: resolveApi, declarations: ignoredIdentifiers } =
      createApiResolver(ast);
    visitReferences(ast, ignoredIdentifiers, {
      readsOnly: true,
      member(node) {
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
      identifier(node) {
        const name = resolveApi(node);
        if (name && identifiers.has(name)) usedGm.add(name);
      },
    });
    if (usedGm.size === grantNames.length) break;
  }
  return usedGm;
};
