import type { ResourceLoader } from '../config/types.ts';
import { getCssModuleCode } from '../runtime/css.ts';
export const loaderModuleCode = (
  inject: import('../config/resolved.ts').NormalizedConfig['cssInject'],
) => `
import { GM_getResourceText, GM_getResourceURL } from '$';
${getCssModuleCode(inject)}
export const cssLoader = (name) => { const css = GM_getResourceText(name); _css(css); return css; };
export const jsonLoader = (name) => JSON.parse(GM_getResourceText(name));
export const rawLoader = (name) => GM_getResourceText(name);
export const urlLoader = (name, type) => {
  return GM_getResourceURL(name, false).replace(
    /^data:application;base64,/,
    'data:' + type + ';base64,',
  );
};
`;
const loaderModId = 'virtual:monkey-resources';
export const resolvedLoaderId = '\0' + loaderModId;

export const resourceModuleCode = (
  loader: ResourceLoader,
  dynamic: boolean,
  resourceName: string,
  mimeType: string,
): string => {
  const name = loader + 'Loader';
  const expression = `${name}(${JSON.stringify(resourceName)},${JSON.stringify(mimeType)})`;
  return [
    `import {${name}} from '${loaderModId}'`,
    dynamic
      ? `let cache; export const _ = () => cache ??= Promise.resolve().then(() => ${expression}).then(value => ({default: value}))`
      : `const _ = ${expression}; export { _ as default }`,
  ].join(';');
};

const resPrefix = 'virtual:monkey-resource:';
const resDynamicPrefix = 'virtual:monkey-resource-lazy:';
export function resourceId(value: string, dynamic = false) {
  return (dynamic ? resDynamicPrefix : resPrefix) + encodeURIComponent(value);
}

export function resolveResourceId(id: string) {
  if (id === loaderModId) return resolvedLoaderId;
  // Keep resource extensions out of Vite's CSS and asset loaders.
  if (id.startsWith(resPrefix) || id.startsWith(resDynamicPrefix))
    return '\0' + id + '\0';
}

export function parseResourceId(id: string) {
  if (!id.startsWith('\0') || !id.endsWith('\0')) return;
  const dynamic = id.startsWith(resDynamicPrefix, 1);
  if (!dynamic && !id.startsWith(resPrefix, 1)) return;
  const prefix = dynamic ? resDynamicPrefix : resPrefix;
  return {
    importName: decodeURIComponent(id.slice(prefix.length + 1, -1)),
    dynamic,
  };
}
