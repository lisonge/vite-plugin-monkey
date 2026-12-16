import assert from 'node:assert/strict';
import MagicString from 'magic-string';
import { parseSync, Visitor } from 'vite';
import type { NameAllocator } from '../ast/names.ts';
import {
  isResourceImport,
  resourceImportData,
} from '../dependencies/import-resource-id.ts';

const vitePrefix = '__vite_ssr_';

/** Vite hardcodes its helper prefix. Temporarily protect user spellings, then
 * rename generated helpers before restoring user code (including public names). */
export function moduleNames(code: string, names: NameAllocator) {
  const helpers = {
    import: names.allocate('link'),
    dynamicImport: names.allocate('load'),
  };
  const replacements = new Map([
    ['__vite_ssr_import__', helpers.import],
    ['__vite_ssr_dynamic_import__', helpers.dynamicImport],
  ]);
  const rename = (
    output: string,
    restoreSpecifier = (value: string) => value,
  ) => {
    if (!output.includes('__vite_ssr_import__')) return replaceHelpers(output);
    // Read Vite's generated import declarations, including re-exports, before
    // replacing references which may appear earlier than their declarations.
    for (const statement of parseSync('module.js', output, {
      sourceType: 'module',
    }).program.body) {
      if (statement.type !== 'VariableDeclaration') continue;
      const declaration = statement.declarations[0];
      const init = declaration.init;
      if (
        declaration.id.type !== 'Identifier' ||
        init?.type !== 'AwaitExpression' ||
        init.argument.type !== 'CallExpression' ||
        init.argument.callee.type !== 'Identifier' ||
        init.argument.callee.name !== '__vite_ssr_import__'
      )
        continue;
      const source = init.argument.arguments[0];
      assert.ok(source.type === 'Literal' && typeof source.value === 'string');
      const specifier = restoreSpecifier(source.value);
      const importName = isResourceImport(specifier)
        ? resourceImportData(specifier)[0]
        : specifier;
      let base =
        importName.replace(/[^a-zA-Z0-9$]+/g, '_').replace(/^_+|_+$/g, '') ||
        '_';
      if (/^[0-9]/.test(base)) base = '_' + base;
      replacements.set(declaration.id.name, names.allocate(base));
    }
    return replaceHelpers(output);
  };
  const replaceHelpers = (output: string) =>
    output.replace(
      /\b__vite_ssr_(?:exports|import|dynamic_import|exportAll|exportName|import_meta|export_default|import_\d+)__\b/g,
      (original) => {
        const name = replacements.get(original);
        assert.ok(name, `Missing generated import name: ${original}`);
        return name;
      },
    );
  // The temporary prefix is replaced in raw text, including string literals.
  // It must be absent even as a substring, unlike a JavaScript binding.
  const source = new MagicString(code);
  const reserved = [code];
  if (code.includes('\\')) {
    new Visitor({
      Identifier(node) {
        reserved.push(node.name);
        if (node.name.includes(vitePrefix))
          source.overwrite(node.start, node.end, node.name);
      },
      Literal(node) {
        if (typeof node.value !== 'string') return;
        reserved.push(node.value);
        if (node.value.includes(vitePrefix))
          source.overwrite(node.start, node.end, JSON.stringify(node.value));
      },
    }).visit(parseSync('module.js', code, { sourceType: 'module' }).program);
  }
  if (!reserved.some((value) => value.includes(vitePrefix)))
    return { input: code, restore: rename, helpers };
  let placeholder = '__monkey_preserved_';
  while (reserved.some((value) => value.includes(placeholder)))
    placeholder += '_';
  return {
    input: source.toString().replaceAll(vitePrefix, placeholder),
    restore: (output: string) =>
      rename(output, (value) =>
        value.replaceAll(placeholder, vitePrefix),
      ).replaceAll(placeholder, vitePrefix),
    helpers,
  };
}
