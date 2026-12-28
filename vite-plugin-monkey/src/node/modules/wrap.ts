import { defaultExpression } from './globals.ts';
import {
  analyzeModule,
  transformModule,
  type ModuleAnalysis,
  type ModuleSource,
} from './transform.ts';
import { isNativeImport } from '../dependencies/import-resource-id.ts';
import {
  createRuntimeHelpers,
  type RuntimeHelpers,
} from '../runtime/helpers.ts';
import MagicString from 'magic-string';
import { createScopes } from '../ast/scopes.ts';
import { visitReferences } from '../ast/references.ts';
import { userWindowId } from '../permissions/names.ts';

/** Wrap one chunk, optionally binding static imports to known globals. */
export async function wrapChunk(
  source: ModuleSource,
  beforeEntry = '',
  globals: Readonly<Record<string, string>> = {},
): Promise<string> {
  const analysis = typeof source === 'string' ? analyzeModule(source) : source;
  const helpers = createRuntimeHelpers(analysis, globals);
  const chunk = await linkChunk(analysis, globals, helpers);
  return chunk.render(chunk.code, beforeEntry);
}

/** Resolve imports before rendering the runtime and external parameters. */
export async function linkChunk(
  analysis: ModuleAnalysis,
  globals: Readonly<Record<string, string>>,
  helpers: RuntimeHelpers,
) {
  const runtime = helpers.bindings;
  const parameters: string[] = [];
  const args: string[] = [];
  let { code } = analysis;
  let remaining = 0;
  for (const id of analysis.imports.keys()) {
    if (id === userWindowId || runtime.has(id)) continue;
    remaining++;
    if (!Object.hasOwn(globals, id) && !isNativeImport(id))
      throw new Error('[plugin-monkey] Unresolved module: ' + id);
  }
  // Replace only references to imported helpers, including Rolldown aliases.
  if (remaining < analysis.imports.size) {
    const body = new MagicString(code);
    if (runtime.size) {
      const { getBinding, declarations } = createScopes(analysis.program);
      visitReferences(analysis.program, declarations, {
        identifier(node) {
          const imported = getBinding(node)?.imported;
          const member = imported && runtime.get(imported.source);
          if (member) body.update(node.start, node.end, member);
        },
      });
    }
    for (const node of analysis.program.body) {
      if (node.type !== 'ImportDeclaration') continue;
      if (node.source.value === userWindowId) {
        // Resolve window outside the entry so a local binding cannot shadow it.
        for (const specifier of node.specifiers) {
          parameters.push(specifier.local.name);
          args.push('window');
        }
      } else if (!runtime.has(node.source.value)) continue;
      body.remove(node.start, node.end);
    }
    code = body.toString();
  }
  const namespaces = new Set<string>();
  const defaults: { start: number; end: number; binding: string }[] = [];
  const external = new Map<string, string>();
  let asynchronous = analysis.asynchronous;
  if (remaining) {
    const transformed = await transformModule({ ...analysis, code });
    for (const {
      name,
      specifier,
      statement,
      references,
    } of transformed.imports) {
      const bound = references.length > 0;
      if (isNativeImport(specifier)) {
        asynchronous = true;
        transformed.code.update(
          statement.start,
          statement.end,
          `${bound ? `const ${name} = ` : ''}await import(${JSON.stringify(specifier)});`,
        );
        continue;
      }
      transformed.code.remove(statement.start, statement.end);
      if (!bound) continue;
      const binding = external.get(specifier) ?? name;
      for (const node of references) {
        if (node.type === 'MemberExpression')
          defaults.push({ start: node.start, end: node.end, binding });
        else if (binding !== name)
          transformed.code.update(node.start, node.end, binding);
      }
      if (binding !== name) continue;
      external.set(specifier, name);
      parameters.push(name);
      args.push(`(${globals[specifier]})`);
      if (analysis.imports.get(specifier)!.namespace) namespaces.add(name);
    }
    // Reuse the namespace adapter for default reads regardless of import order.
    for (const { start, end, binding } of defaults) {
      if (namespaces.size) {
        namespaces.add(binding);
        transformed.code.update(start, end, `${binding}.default`);
        continue;
      }
      transformed.code.update(
        start,
        end,
        defaults.length > 1
          ? `(${analysis.runtimeName}.default(${binding}))`
          : defaultExpression(binding),
      );
    }
    code = transformed.code.toString();
  }
  const setup = parameters
    .filter((name) => namespaces.has(name))
    .map((name) => `${name} = ${analysis.runtimeName}.esm(${name});\n`)
    .join('');
  const argument = helpers.argument(
    namespaces.size ? 'esm' : defaults.length > 1 ? 'default' : undefined,
  );
  if (argument) {
    parameters.unshift(analysis.runtimeName);
    args.unshift(argument);
  }
  return {
    code,
    render(body: string, beforeEntry: string) {
      return `(${asynchronous ? 'async ' : ''}function (${parameters.join(',')}) {\n'use strict';\n${setup}${beforeEntry}${body}\n})(${args.join(',')});`;
    },
  };
}
