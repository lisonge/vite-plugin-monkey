import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import { createNameAllocator } from '../ast/names.ts';
import type { ResourceLoader } from '../config/types.ts';
import { cssResourceModuleId } from '../runtime/css.ts';
import { assetModuleId } from '../assets/resolve.ts';

export interface ResourceId {
  importName: string;
  dynamic: boolean;
}

export const resourceReadId = 'virtual:monkey-resource-reads';

export const resourceModuleCode = (
  { importName, dynamic }: ResourceId,
  loader: ResourceLoader,
  resourceName: string,
  mimeType?: string,
): string => {
  const name = JSON.stringify(resourceName);
  let imports = `import { GM_getResourceText } from '$';`;
  let expression = `GM_getResourceText(${name})`;
  if (loader === 'css') {
    // CSS has its own side-effect cache shared across aliases.
    const css = `import { _cssResource } from '${cssResourceModuleId}';`;
    imports = dynamic ? css : imports + css;
    expression = dynamic
      ? `() => ({ default: _cssResource(${name}) })`
      : `_cssResource(${name}, GM_getResourceText)`;
  } else {
    if (loader === 'url') {
      imports = `import { getAssetUrl } from '${assetModuleId}';`;
      expression = `getAssetUrl(${name}, ${JSON.stringify(mimeType)})`;
    } else if (loader === 'json') expression = `JSON.parse(${expression})`;
    // Leave one marker per virtual module until unused load functions are gone.
    const marker = dynamic ? 'lazy' : 'eager';
    imports += `import { ${marker} } from '${resourceReadId}';`;
    expression = `${marker}(${JSON.stringify(importName)}, ${expression})`;
  }
  if (!dynamic)
    return `${imports} const value = ${expression}; export default value;`;
  return `${imports}
let pending;
export const load = () => pending ??= Promise.resolve().then(${expression});`;
};

export interface ResourceReads {
  eager?: ESTree.CallExpression;
  lazy?: ESTree.CallExpression;
}

export function inlineResourceReads(
  ast: ESTree.Program,
  result: MagicString,
  reads: Iterable<ResourceReads>,
) {
  let names;
  for (const { eager, lazy } of reads) {
    const expr = (eager ?? lazy)!.arguments[1];
    const value = result.slice(expr.start, expr.end);
    if (eager && lazy) {
      // A static import inside a lazy local module can run second.
      // Cache the namespace so that even a JSON null is read only once.
      names ??= createNameAllocator(ast);
      const cache = names.allocate('cached');
      const get = names.allocate('read');
      result.prepend(
        `let ${cache}; const ${get} = () => ${cache} ??= { default: ${value} };\n`,
      );
      result.update(eager.start, eager.end, `${get}().default`);
      result.update(lazy.start, lazy.end, get);
    } else if (eager) result.update(eager.start, eager.end, value);
    else if (lazy)
      result.update(lazy.start, lazy.end, `() => ({ default: ${value} })`);
  }
}

const resPrefix = 'virtual:monkey-resource:';
export const resourceId = (value: string, dynamic = false) =>
  resPrefix + (dynamic ? 'lazy:' : '') + encodeURIComponent(value);

export function resolveResourceId(id: string) {
  if (id === assetModuleId || id === resourceReadId)
    return { id, external: true, moduleSideEffects: false };
  // Keep resource extensions out of Vite's CSS and asset loaders.
  if (id.startsWith(resPrefix)) return '\0' + id + '\0';
}

export function parseResourceId(id: string) {
  if (!id.startsWith('\0' + resPrefix) || !id.endsWith('\0')) return;
  const value = id.slice(resPrefix.length + 1, -1);
  const dynamic = value.startsWith('lazy:');
  return {
    importName: decodeURIComponent(dynamic ? value.slice(5) : value),
    dynamic,
  };
}
