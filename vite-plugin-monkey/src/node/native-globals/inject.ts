import MagicString from 'magic-string';
import type { ESTree } from 'vite';
import { visitReferences } from '../ast/references.ts';
import { createScopes } from '../ast/scopes.ts';
import { gmNamespaceKeys } from '../permissions/names.ts';
import { nativeGlobalsId } from './config.ts';

export function globalsFilter(names: readonly string[]) {
  const alternatives = names
    .map((name) => name.replace(/\$/g, '\\$'))
    .join('|');
  // Configured names are ASCII identifiers; $ is also an identifier character.
  return new RegExp(`(?:^|[^\\w$])(?:${alternatives})(?![\\w$])`);
}

export function referencedGlobals(
  ast: ESTree.Program,
  names: readonly string[],
) {
  const { getBinding, declarations: ignored } = createScopes(ast);
  const candidates = new Set(names);
  const used = new Set<string>();
  visitReferences(ast, ignored, {
    identifier(node) {
      if (candidates.has(node.name) && !getBinding(node)) used.add(node.name);
    },
  });
  return used;
}

export interface GlobalSource {
  from: string;
  imports: readonly string[];
}

export function globalStatements(
  sources: GlobalSource[],
  used: Set<string>,
  kind: 'import' | 'export' | 'require',
) {
  let code = '';
  const properties: string[] = [];
  const imports: string[] = [];
  for (const source of sources) {
    const names = source.imports.filter((name) => used.has(name));
    if (!names.length) continue;
    const specifiers = names.map((name) => {
      const key = source.from === '$' && gmNamespaceKeys.get(name);
      if (!key || kind === 'import') return name;
      return kind === 'export' ? `${name} as "${key}"` : `"${key}": ${name}`;
    });
    if (kind === 'require') {
      imports.push(...names);
      properties.push(...specifiers);
    } else {
      code += `${kind} { ${specifiers.join(', ')} } from ${JSON.stringify(source.from)};\n`;
    }
  }
  // require() retains the entire namespace. Re-export only this module's names.
  if (properties.length) {
    const source = nativeGlobalsId + '?' + imports.join(',');
    return `const { ${properties.join(', ')} } = require(${JSON.stringify(source)});\n`;
  }
  return code;
}

export function injectGlobals(
  code: string,
  ast: ESTree.Program,
  sources: GlobalSource[],
  commonjs?: boolean,
) {
  const names = sources.flatMap((source) => source.imports);
  const detectCommonJs =
    commonjs === undefined &&
    !ast.body.some((node) => /^(Import|Export)/.test(node.type));
  const used = referencedGlobals(
    ast,
    detectCommonJs ? [...names, 'module', 'exports'] : names,
  );
  commonjs ??= detectCommonJs && (used.has('module') || used.has('exports'));
  const prefix = globalStatements(
    sources,
    used,
    commonjs ? 'require' : 'import',
  );
  if (!prefix) return;
  const result = new MagicString(code);
  const start = code.startsWith('#!') ? code.indexOf('\n') + 1 : 0;
  result.appendLeft(start, prefix);
  return { code: result.toString(), map: result.generateMap({ hires: true }) };
}
