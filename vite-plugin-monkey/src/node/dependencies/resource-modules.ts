import type { ResourceLoader } from '../config/types.ts';
import { cssModuleId } from '../runtime/css.ts';
export const loaderModuleCode = `
import { GM_getResourceText, GM_getResourceURL } from '$';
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
  mimeType?: string,
): string => {
  const name = JSON.stringify(resourceName);
  const imports =
    loader === 'css'
      ? `import { _css } from '${cssModuleId}'; import { GM_getResourceText } from '$';`
      : `import { ${loader}Loader } from '${loaderModId}';`;
  const expression =
    loader === 'css'
      ? `_css.resource(GM_getResourceText, ${name})`
      : loader === 'url'
        ? `urlLoader(${name}, ${JSON.stringify(mimeType)})`
        : `${loader}Loader(${name})`;
  if (!dynamic)
    return `${imports} const value = ${expression}; export default value;`;
  return `${imports}
let cache;
export const _ = () => cache ??= Promise.resolve().then(() => {
  const value = ${expression};
  return { default: value };
});`;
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
