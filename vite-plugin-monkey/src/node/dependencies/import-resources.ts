import MagicString from 'magic-string';
import { parseSync } from 'vite';
import type { MonkeyContext } from '../config/context.ts';
import { registerResource } from '../assets/resources.ts';
import { getProgramImportNodes } from '../utils/imports.ts';
import {
  isResourceImport,
  resourceImportData,
  resourceImportPrefix,
} from './import-resource-id.ts';

/** Resolve only resource imports retained in final emitted code (also works in watch). */
export function rewriteResourceImports(
  code: string,
  loader: string,
  context: MonkeyContext,
  grant: 'GM_getResourceText' | 'GM_getResourceURL',
  staticMarker?: (name: string) => string,
) {
  const resources = new Set<string>();
  const staticImports: Record<string, string> = {};
  let dynamic = false;
  if (!code.includes(resourceImportPrefix))
    return { code, resources, staticImports, dynamic };
  const result = new MagicString(code);
  for (const { node, value } of getProgramImportNodes(
    parseSync('imports.js', code).program,
    !!staticMarker,
  )) {
    if (!isResourceImport(value)) continue;
    if (node.type !== 'ImportExpression' && !staticMarker) continue;
    const [importName, url] = resourceImportData(value);
    const name = 'import:' + importName;
    const declared = context.config.userscript.grant;
    if (Array.isArray(declared) && !declared.includes(grant))
      throw new Error(
        `[plugin-monkey] Resource imports require ${grant}; add it to userscript.grant`,
      );
    context.state.requiredGrants.add(grant);
    registerResource(
      context.state.collectResource,
      context.config.userscript.resource,
      name,
      url,
    );
    resources.add(name);
    if (node.type === 'ImportExpression') {
      dynamic = true;
      result.update(node.start, node.end, `${loader}(${JSON.stringify(name)})`);
    } else {
      const marker = staticMarker!(name);
      staticImports[marker] = name;
      result.update(node.source.start, node.source.end, JSON.stringify(marker));
    }
  }
  return { code: result.toString(), resources, staticImports, dynamic };
}
