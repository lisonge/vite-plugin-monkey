import type { ResolvedConfig } from 'vite';
import type { PreparedBuild } from './prepare.ts';
import { renderRegistry } from './registry.ts';
import { wrapChunk } from '../modules/wrap.ts';
import { minifyScript } from './minify.ts';
import type { MonkeyContext } from '../config/context.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { createResourceImporter } from '../runtime/import-resource.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { identifierSource } from '../modules/names.ts';

export async function renderScript(
  input: PreparedBuild,
  globals: Readonly<Record<string, string>>,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
  context: MonkeyContext,
): Promise<string> {
  const only =
    input.outputModules.size === 1
      ? input.outputModules.values().next().value
      : undefined;
  const bindings = { ...globals, ...input.runtimeGlobals };
  const wrapped =
    only && (await wrapChunk(only.chunk.code, input.cssPrelude, bindings));
  let code =
    wrapped === undefined ? await renderRegistry(input, bindings) : wrapped;
  if (code.includes('virtual:user-import:')) {
    const loader = getSafeIdentifier('importResource', identifierSource(code));
    const rewritten = rewriteResourceImports(
      code,
      loader,
      context,
      'GM_getResourceText',
    );
    if (rewritten.resources.size) {
      code = `(function () {\n'use strict';\nconst ${loader} = (${createResourceImporter.toString()})(name => GM_getResourceText(name));\n${rewritten.code}\n})();`;
    }
  }
  return minifyScript(code, config);
}
