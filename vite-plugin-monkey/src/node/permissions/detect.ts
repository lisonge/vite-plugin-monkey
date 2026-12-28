import { isWindow, visitApiReferences } from './resolve.ts';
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
  entryCode: string,
  injectCssCode?: string,
  allowDynamic = false,
): Set<string> => {
  const usedGm = new Set<string>();
  for (const code of [entryCode, injectCssCode]) {
    if (!code || !apiPattern.test(code)) continue;
    const ast = context.parse(code, { preserveParens: false });
    visitApiReferences(ast, {
      member(object, property) {
        if (property === undefined) {
          if (!allowDynamic && ['GM', 'userWindow'].includes(object))
            throw new Error(
              '[plugin-monkey] Cannot detect permissions for dynamic API access. Set userscript.grant to a callback or an explicit grant array.',
            );
          return;
        }
        if (isWindow(object) && identifiers.has(property)) {
          usedGm.add(property);
          return;
        }
        const namespace = object === 'userWindow' ? 'window' : object;
        const name = namespace + '.' + property;
        if (members.has(name)) usedGm.add(name);
      },
      identifier(name) {
        if (identifiers.has(name)) usedGm.add(name);
      },
    });
  }
  return usedGm;
};
