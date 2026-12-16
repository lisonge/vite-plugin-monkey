import MagicString from 'magic-string';
import { parseSync } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import { registerBuildResource } from '../assets/resources.ts';
import { getProgramImportNodes } from '../ast/imports.ts';
import { isResourceImport, resourceImportData } from './import-resource-id.ts';

export function resourceImport(id: string) {
  const [importName, url] = resourceImportData(id);
  const name = 'import:' + importName;
  return { name, url, grant: 'GM_getResourceText' as const };
}

/** Rewrite cached imports in the main userscript. */
export function rewriteResourceImports(
  code: string,
  context: MonkeyContext,
  loader: string,
) {
  const ast = parseSync('module.js', code, { sourceType: 'module' }).program;
  const result = new MagicString(code);
  for (const { node, value } of getProgramImportNodes(ast)) {
    if (node.type !== 'ImportExpression' || !isResourceImport(value)) continue;
    const name = registerBuildResource(context, resourceImport(value));
    result.update(node.start, node.end, `${loader}(${JSON.stringify(name)})`);
  }
  return result.toString();
}
