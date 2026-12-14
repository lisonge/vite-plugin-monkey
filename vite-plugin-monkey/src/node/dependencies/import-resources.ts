import MagicString from 'magic-string';
import { parseSync } from 'vite';
import { collectNames } from '../modules/names.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import type { MonkeyContext } from '../config/context.ts';
import { registerBuildResource } from '../assets/resources.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import {
  isResourceImport,
  resourceImportData,
  resourceImportPrefix,
} from './import-resource-id.ts';

/** Resolve only resource imports retained in final emitted code (also works in watch). */
export function rewriteResourceImports(
  code: string,
  context: MonkeyContext,
  grant: 'GM_getResourceText' | 'GM_getResourceURL',
  getLoader?: () => string,
  staticMarker?: (name: string) => string,
) {
  if (!code.includes(resourceImportPrefix)) return;
  const ast = parseSync('module.js', code, { sourceType: 'module' }).program;
  const resources = new Set<string>();
  const staticImports: Record<string, string> = {};
  let loader: string | undefined;
  const result = new MagicString(code);
  for (const { node, value } of getProgramImportNodes(ast, !!staticMarker)) {
    if (!isResourceImport(value)) continue;
    if (node.type !== 'ImportExpression' && !staticMarker) continue;
    const [importName, url] = resourceImportData(value);
    const name = 'import:' + importName;
    registerBuildResource(context, { name, url, grant });
    resources.add(name);
    if (node.type === 'ImportExpression') {
      loader ??=
        getLoader?.() ??
        getSafeIdentifier('importResource', collectNames(code, ast).source);
      result.update(node.start, node.end, `${loader}(${JSON.stringify(name)})`);
    } else {
      const marker = staticMarker!(name);
      staticImports[marker] = name;
      result.update(node.source.start, node.source.end, JSON.stringify(marker));
    }
  }
  return { code: result.toString(), resources, staticImports, loader };
}
