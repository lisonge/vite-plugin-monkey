import assert from 'node:assert/strict';
import MagicString from 'magic-string';
import { moduleRunnerTransform, parseSync, Visitor, type ESTree } from 'vite';
import { moduleNames } from './names.ts';
import { createNameAllocator } from '../ast/names.ts';
import {
  isNativeImport,
  isResourceImport,
} from '../dependencies/import-resource-id.ts';
import { createInjector } from './injector.ts';
import { staticString } from '../ast/imports.ts';
import { visitReferences } from '../ast/references.ts';

interface ImportBinding {
  namespace: boolean;
}

export type ModuleAnalysis = ReturnType<typeof analyzeModule>;
export type ModuleSource = string | ModuleAnalysis;

/** Inspect original syntax so generated import awaits never make a module async. */
export function analyzeModule(
  code: string,
  filename = 'userscript.js',
  ast: ESTree.Program = parseSync(filename, code, { sourceType: 'module' })
    .program,
) {
  const imports = new Map<string, ImportBinding>();
  const importedNames = new Set<string>();
  const names = createNameAllocator(ast);
  const injector = createInjector(names);
  for (const node of ast.body) {
    if (node.type.startsWith('Export'))
      throw new Error('[plugin-monkey] Unexpected entry export in ' + filename);
    if (node.type !== 'ImportDeclaration') continue;
    const id = node.source.value;
    const binding: ImportBinding = imports.get(id) ?? {
      namespace: false,
    };
    for (const specifier of node.specifiers) {
      if (specifier.type === 'ImportNamespaceSpecifier')
        binding.namespace = true;
      else importedNames.add(specifier.local.name);
    }
    imports.set(id, binding);
  }
  let depth = 0;
  let asynchronous = false;
  let hasResourceImports = [...imports.keys()].some(isResourceImport);
  const source = new MagicString(code);
  new Visitor({
    FunctionDeclaration() {
      depth++;
    },
    FunctionExpression() {
      depth++;
    },
    ArrowFunctionExpression() {
      depth++;
    },
    'FunctionDeclaration:exit'() {
      depth--;
    },
    'FunctionExpression:exit'() {
      depth--;
    },
    'ArrowFunctionExpression:exit'() {
      depth--;
    },
    AwaitExpression() {
      if (!depth) asynchronous = true;
    },
    VariableDeclaration(node) {
      if (!depth && node.kind === 'await using') asynchronous = true;
    },
    ForOfStatement(node) {
      if (!depth && node.await) asynchronous = true;
    },
    ImportExpression(node) {
      const id = staticString(node.source);
      if (id === undefined)
        throw new Error(
          '[plugin-monkey] Module output requires a statically known import in ' +
            filename,
        );
      if (isResourceImport(id)) hasResourceImports = true;
      if (isNativeImport(id)) return;
      // External globals are already present via @require. Reuse the wrapper's
      // namespace binding so static and dynamic imports observe the same object.
      const local = injector.use(id, '*', 'externalModule');
      const binding = imports.get(id) ?? { namespace: true };
      binding.namespace = true;
      imports.set(id, binding);
      source.update(node.start, node.end, '(async () => ' + local + ')()');
    },
    MetaProperty(node) {
      if (node.meta.name === 'import')
        throw new Error(
          `[plugin-monkey] Unresolved import.meta in ${filename}: userscript and Worker bundles have no stable module URL. Use a static asset import or new URL('./asset', import.meta.url) that Vite can resolve at build time.`,
        );
    },
    TaggedTemplateExpression(node) {
      // Capture before substitutions and call unbound. Terser can fold a comma
      // expression tag back into a bound member call.
      if (node.tag.type === 'Identifier' && importedNames.has(node.tag.name))
        source.update(
          node.tag.start,
          node.tag.end,
          `((tag) => (...args) => tag(...args))(${node.tag.name})`,
        );
    },
  }).visit(ast);
  if (source.hasChanged()) code = injector.imports() + source.toString();
  const program = source.hasChanged()
    ? parseSync(filename, code, { sourceType: 'module' }).program
    : ast;
  return {
    code,
    names,
    imports,
    asynchronous,
    program,
    runtimeName: names.allocate('_rt'),
    hasResourceImports,
  };
}

function isCall(node: ESTree.Node | null | undefined, name: string): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === name
  );
}

/** The only adapter for Vite's generated module-runner protocol. */
export async function transformModule(
  analysis: ModuleAnalysis,
  filename = 'userscript.js',
) {
  const names = moduleNames(analysis.code, analysis.names);
  const transformed = await moduleRunnerTransform(
    names.input,
    { mappings: '' },
    filename,
    names.input,
  );
  if (!transformed) throw new Error(`Cannot transform module: ${filename}`);
  transformed.code = names.restore(transformed.code);
  const ast = parseSync(filename, transformed.code, {
    sourceType: 'module',
  }).program;
  const code = new MagicString(transformed.code);
  const declarations = new Set<ESTree.Node>();
  const imports = new Map<
    string,
    {
      name: string;
      references: ESTree.Node[];
      specifier: string;
      statement: ESTree.Statement;
    }
  >();
  for (const statement of ast.body) {
    if (statement.type === 'VariableDeclaration') {
      const declaration = statement.declarations[0];
      const init = declaration.init;
      if (
        init?.type === 'AwaitExpression' &&
        init.argument.type === 'CallExpression' &&
        isCall(init.argument, names.helpers.import)
      ) {
        const argument = init.argument.arguments[0];
        assert.ok(
          argument.type === 'Literal' &&
            typeof argument.value === 'string' &&
            declaration.id.type === 'Identifier',
        );
        declarations.add(declaration.id);
        imports.set(declaration.id.name, {
          name: declaration.id.name,
          references: [],
          specifier: argument.value,
          statement,
        });
      }
    }
  }
  // A generated namespace name can also be a runtime property key.
  visitReferences(ast, declarations, {
    member(node) {
      if (node.object.type !== 'Identifier') return;
      const binding = imports.get(node.object.name);
      if (
        !binding ||
        isNativeImport(binding.specifier) ||
        analysis.imports.get(binding.specifier)?.namespace
      )
        return;
      const key = node.computed
        ? staticString(node.property)
        : node.property.name;
      if (key !== 'default') return;
      // Track the whole default access so linking can replace it with a live read.
      declarations.add(node.object);
      binding.references.push(node);
    },
    identifier(node) {
      if (node.name === names.helpers.dynamicImport)
        code.update(node.start, node.end, 'import');
      else imports.get(node.name)?.references.push(node);
    },
  });
  return { code, imports: [...imports.values()] };
}
