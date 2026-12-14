import { parseSync, type ResolvedConfig } from 'vite';
import type { PreparedBuild } from './prepare.ts';
import { renderRegistry } from './registry.ts';
import { wrapChunk } from '../modules/wrap.ts';
import { minifyScript } from './minify.ts';
import type { MonkeyContext } from '../config/context.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { createResourceImporter } from '../runtime/import-resource.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { analyzeModule, type ModuleSource } from '../modules/transform.ts';
import { nativeGlobalsBootstrapId } from '../native-globals/config.ts';
import { buildNativeGlobals } from '../native-globals/build.ts';
import { referencedGlobals } from '../native-globals/inject.ts';

export async function renderScript(
  input: PreparedBuild,
  globals: Readonly<Record<string, string>>,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
  context: MonkeyContext,
): Promise<string> {
  const sources = new Map<string, ModuleSource>();
  const bindings = { ...globals, ...input.runtimeGlobals };
  const { nativeGlobals, nativeGlobalsSource } = context.config;
  const imported = new Set<string>();
  const reserved: string[] = [];
  for (const [name, { chunk }] of input.outputModules) {
    const analysis = analyzeModule(chunk.code, name);
    sources.set(name, analysis);
    if (nativeGlobals.length) {
      reserved.push(analysis.names.source);
      for (const key of analysis.imports.get(nativeGlobalsBootstrapId)?.names ??
        [])
        imported.add(key);
    }
  }
  const only = sources.size === 1 ? sources.values().next().value : undefined;
  let nativeName = '';
  if (nativeGlobals.length) {
    nativeName = getSafeIdentifier(
      '_nativeGlobals',
      reserved.join('\n'),
      nativeGlobals,
    );
    if (imported.size) bindings[nativeGlobalsBootstrapId] = nativeName;
  }
  const wrapped = only && (await wrapChunk(only, input.cssPrelude, bindings));
  let code =
    wrapped === undefined
      ? await renderRegistry(input, sources, bindings)
      : wrapped;
  const rewritten = rewriteResourceImports(code, context, 'GM_getResourceText');
  if (rewritten?.loader)
    code = `(function () {\n'use strict';\nconst ${rewritten.loader} = (${createResourceImporter.toString()})(name => GM_getResourceText(name));\n${rewritten.code}\n})();`;
  if (nativeGlobals.length) {
    const runtimeNames = referencedGlobals(
      parseSync('userscript.js', code, { sourceType: 'module' }).program,
      nativeGlobals,
    );
    // Imports in user modules refer to nativeName. Bind free references in the
    // generated loader too, without changing the page or the polyfills.
    if (runtimeNames.size || imported.size) {
      const initializer = await buildNativeGlobals(
        nativeGlobals.filter(
          (name) => imported.has(name) || runtimeNames.has(name),
        ),
        nativeGlobalsSource,
        config.root,
      );
      const declarations = runtimeNames.size
        ? `const { ${[...runtimeNames].join(', ')} } = ${nativeName};`
        : '';
      code = `(function (${nativeName}) {\n${declarations}\n${code}\n})(${initializer});`;
    }
  }
  return minifyScript(code, config);
}
