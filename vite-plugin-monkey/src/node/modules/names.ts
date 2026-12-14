import assert from 'node:assert/strict';
import MagicString from 'magic-string';
import { parseSync, Visitor, type ESTree } from 'vite';
import { getSafeIdentifier, getUpperCaseName } from '../utils/code.ts';
import { workerRuntimeId } from '../workers/graph.ts';
import { nativeGlobalsBootstrapId } from '../native-globals/config.ts';
import {
  isResourceImport,
  resourceImportData,
} from '../dependencies/import-resource-id.ts';

export const runtimeAliases: ReadonlyMap<string, string> = new Map([
  [workerRuntimeId, 'virtual:workers'],
  [nativeGlobalsBootstrapId, 'virtual:native-globals'],
]);

const vitePrefix = '__vite_ssr_';
export const moduleIdentifiers = {
  registry: 'registry',
  register: 'register',
  namespace: 'namespace',
  import: 'link',
  dynamicImport: 'load',
  exportAll: 'exportAll',
  exportName: 'exportName',
  defaultExport: 'defaultExport',
} as const;

const reservedBindings = new Set(
  'arguments eval await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
    ' ',
  ),
);

export function collectNames(code: string, ast: ESTree.Program) {
  const identifiers = new Set<string>();
  const decoded: string[] = [];
  const escaped = code.includes('\\');
  new Visitor({
    Identifier(node) {
      identifiers.add(node.name);
      if (escaped) decoded.push(node.name);
    },
    Literal(node) {
      if (escaped && typeof node.value === 'string') decoded.push(node.value);
    },
  }).visit(ast);
  return {
    source: escaped ? code + '\n' + decoded.join('\n') : code,
    identifiers,
  };
}

/** Unescaped source already contains every spelling needed for collision checks. */
export function identifierSource(code: string) {
  if (!code.includes('\\')) return code;
  return collectNames(
    code,
    parseSync('module.js', code, { sourceType: 'module' }).program,
  ).source;
}

/** Vite hardcodes its helper prefix. Temporarily protect user spellings, then
 * rename generated helpers before restoring user code (including public names). */
export function moduleNames(
  code: string,
  names: ReturnType<typeof collectNames>,
  importAlias?: (specifier: string) => string | undefined,
) {
  const { source: reserved, identifiers } = names;
  const allocated: string[] = [];
  const allocate = (base: string) => {
    const name = getSafeIdentifier(base, reserved, allocated);
    allocated.push(name);
    return name;
  };
  const helpers = {
    import: allocate(moduleIdentifiers.import),
    dynamicImport: allocate(moduleIdentifiers.dynamicImport),
    exportAll: allocate(moduleIdentifiers.exportAll),
    exportName: allocate(moduleIdentifiers.exportName),
  };
  const replacements = new Map([
    ['__vite_ssr_import__', helpers.import],
    ['__vite_ssr_dynamic_import__', helpers.dynamicImport],
    ['__vite_ssr_exportAll__', helpers.exportAll],
    ['__vite_ssr_exportName__', helpers.exportName],
    ['__vite_ssr_export_default__', allocate(moduleIdentifiers.defaultExport)],
  ]);
  const rename = (
    output: string,
    restoreSpecifier = (value: string) => value,
  ) => {
    if (!output.includes('__vite_ssr_import__')) return replaceHelpers(output);
    const used = new Set([...identifiers, ...allocated, ...reservedBindings]);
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
      const alias = importAlias?.(specifier) ?? runtimeAliases.get(specifier);
      const importName = isResourceImport(specifier)
        ? resourceImportData(specifier)[0]
        : (getUpperCaseName(alias?.slice('virtual:'.length)) ?? specifier);
      let base =
        importName.replace(/[^a-zA-Z0-9$]+/g, '_').replace(/^_+|_+$/g, '') ||
        '_';
      if (/^[0-9]/.test(base)) base = '_' + base;
      // Package specifiers and longer identifiers are not binding collisions.
      const name = getSafeIdentifier(base, used, undefined, true);
      used.add(name);
      replacements.set(declaration.id.name, name);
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
  if (!reserved.includes(vitePrefix))
    return { input: code, restore: rename, helpers };
  const placeholder = getSafeIdentifier(
    '__monkey_preserved_',
    reserved,
    allocated,
  );
  const source = new MagicString(code);
  new Visitor({
    Identifier(node) {
      if (node.name.includes(vitePrefix))
        source.overwrite(node.start, node.end, node.name);
    },
    Literal(node) {
      if (typeof node.value === 'string' && node.value.includes(vitePrefix))
        source.overwrite(node.start, node.end, JSON.stringify(node.value));
    },
  }).visit(parseSync('module.js', code, { sourceType: 'module' }).program);
  return {
    input: source.toString().replaceAll(vitePrefix, placeholder),
    restore: (output: string) =>
      rename(output, (value) =>
        value.replaceAll(placeholder, vitePrefix),
      ).replaceAll(placeholder, vitePrefix),
    helpers,
  };
}
