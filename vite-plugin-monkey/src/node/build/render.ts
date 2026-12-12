import { parseSync, type ResolvedConfig } from 'vite';
import type { PreparedBuild } from './prepare.ts';
import { renderRegistry } from './registry.ts';
import { wrapChunk } from '../modules/wrap.ts';
import { minifyScript } from './minify.ts';
import type { MonkeyContext } from '../config/context.ts';
import { rewriteResourceImports } from '../dependencies/import-resources.ts';
import { resourceImportPrefix } from '../dependencies/import-resource-id.ts';
import { createResourceImporter } from '../runtime/import-resource.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { identifierSource, inspectIdentifiers } from '../modules/names.ts';
import { nativeGlobalsBootstrapId } from '../native-globals/config.ts';
import { buildNativeGlobals } from '../native-globals/build.ts';
import { referencedNativeGlobals } from '../native-globals/inject.ts';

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
  const { nativeGlobals, nativeGlobalsSource } = context.config;
  const imported = new Set<string>();
  let nativeName = '';
  if (nativeGlobals.length) {
    const reserved = Array.from(input.outputModules.values(), ({ chunk }) => {
      const { ast, source } = inspectIdentifiers(chunk.code);
      for (const node of ast.body) {
        if (
          node.type !== 'ImportDeclaration' ||
          node.source.value !== nativeGlobalsBootstrapId
        )
          continue;
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier') {
            const key = specifier.imported;
            imported.add(key.type === 'Identifier' ? key.name : key.value);
          }
        }
      }
      return source;
    });
    nativeName = getSafeIdentifier(
      '_nativeGlobals',
      reserved.join('\n'),
      nativeGlobals,
    );
    if (imported.size) bindings[nativeGlobalsBootstrapId] = nativeName;
  }
  const wrapped =
    only && (await wrapChunk(only.chunk.code, input.cssPrelude, bindings));
  let code =
    wrapped === undefined ? await renderRegistry(input, bindings) : wrapped;
  if (code.includes(resourceImportPrefix)) {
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
  if (nativeGlobals.length) {
    const runtimeNames = referencedNativeGlobals(
      parseSync('userscript.js', code, { sourceType: 'module' }).program,
      nativeGlobals,
    );
    // Imports in user modules refer to nativeName. Bind free references in the
    // generated loader too, without changing either the page or core-js itself.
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
