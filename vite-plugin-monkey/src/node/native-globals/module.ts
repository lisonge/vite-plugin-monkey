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
  // Internal bindings must not collide with requested export names.
  return `${exports.join('\n')}
const _native = ${iframeGlobalsExpression(iframeNames)};
${iframeNames
  .map(
    (name, index) =>
      `const _value${index} = _native[${JSON.stringify(name)}];\nexport { _value${index} as ${name} };`,
  )
  .join('\n')}`;
}

export function iframeGlobalsExpression(names: readonly string[]) {
  return `(() => {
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
  const read = name => {
    const value = cleanWindow[name];
    // Window methods such as fetch need their receiver; constructors retain their prototype.
    return typeof value === 'function' && !('prototype' in value) ? value.bind(cleanWindow) : value;
  };
  return { ${names.map((name) => `${JSON.stringify(name)}: read(${JSON.stringify(name)})`).join(', ')} };
})()`;
}
