import type { ResolvedConfig } from 'vite';
import type { PreparedBuild } from './prepare.ts';
import { linkChunk, wrapChunk } from '../modules/wrap.ts';
import { minifyScript } from './minify.ts';
import type { MonkeyContext } from '../config/context.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { createRuntimeHelpers } from '../runtime/helpers.ts';

export async function renderScript(
  input: PreparedBuild,
  globals: Readonly<Record<string, string>>,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
  context: MonkeyContext,
): Promise<string> {
  const { analysis } = input;
  const helpers = createRuntimeHelpers(analysis, globals, input.runtime);
  const chunk = await linkChunk(analysis, globals, helpers);
  const body = helpers.loader
    ? rewriteResourceImports(chunk.code, context, helpers.loader)
    : chunk.code;
  const entry = chunk.render(body, input.beforeEntry);
  const polyfill = input.polyfill
    ? (await wrapChunk(input.polyfill.code)) + '\n'
    : '';
  return minifyScript(polyfill + entry, config);
}
