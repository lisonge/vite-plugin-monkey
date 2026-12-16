import type { NativeGlobalsSource } from '../config/types.ts';
import { resolvePolyfill } from './polyfill.ts';

export function nativeGlobalsModule(
  names: readonly string[],
  source: NativeGlobalsSource,
) {
  const exports: string[] = [];
  const iframeNames: string[] = [];
  for (const name of names) {
    const polyfill = source === 'polyfill' ? resolvePolyfill(name) : undefined;
    if (polyfill)
      exports.push(
        `export { ${polyfill.importName} as ${name} } from ${JSON.stringify(polyfill.entry)};`,
      );
    else iframeNames.push(name);
  }
  if (!iframeNames.length) return exports.join('\n');
  // Each export is independently removable, including the shared iframe when unused.
  return `${exports.join('\n')}
const read = /* @__PURE__ */ (() => {
  let cleanWindow = globalThis;
  // Workers already have their own globals and cannot create an iframe.
  if (typeof document !== 'undefined') {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    document.documentElement.appendChild(frame);
    // Keep the document active for APIs such as XMLHttpRequest.
    cleanWindow = frame.contentWindow;
  }
  return name => {
    const value = cleanWindow[name];
    // Window methods such as fetch need their receiver; constructors retain their prototype.
    return typeof value === 'function' && !('prototype' in value) ? value.bind(cleanWindow) : value;
  };
})();
${iframeNames
  .map(
    (name) =>
      `const _${name} = /* @__PURE__ */ read(${JSON.stringify(name)});\nexport { _${name} as ${name} };`,
  )
  .join('\n')}`;
}
