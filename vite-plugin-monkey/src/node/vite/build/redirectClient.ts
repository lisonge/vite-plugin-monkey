import type { Plugin } from 'vite';
import { gmIdentifiers } from '../../permissions/names.ts';

// https://github.com/Tampermonkey/tampermonkey/issues/1567
const clientSourceId = '$';
export const clientId = '\0virtual:monkey-client';
export const redirectClientFactory = (): Plugin => {
  return {
    name: 'plugin-monkey:redirectClient',
    enforce: 'pre',
    apply: 'build',
    resolveId(source) {
      if (source === clientSourceId) {
        return clientId;
      }
    },
    load(id) {
      if (id !== clientId) return;
      const identifiers = ['GM', ...gmIdentifiers, 'unsafeWindow'];
      // https://github.com/evanw/esbuild/issues/2267#issuecomment-1138445856
      return [
        ...identifiers.map(
          (v) =>
            `var _${v} = /* @__PURE__ */ (() => typeof ${v} != "undefined" ? ${v} : undefined)();`,
        ),
        'var sandbox = /* @__PURE__ */ (() => window)();',
        `export {${identifiers.map((v) => `  _${v} as ${v},`).join('\n')} sandbox as userWindow };`,
      ].join('\n');
    },
  };
};
