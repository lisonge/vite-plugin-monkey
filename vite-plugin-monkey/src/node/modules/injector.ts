import type { ESTree } from 'vite';
import { getSafeIdentifier } from '../utils/code.ts';

/** Share the module's identifier set so later namespace allocation sees new bindings. */
export function createInjector(
  used = new Set<string>(),
  existing: readonly ESTree.ImportDeclaration[] = [],
) {
  const locals = new Map<string, string>();
  const imports: string[] = [];
  function use(id: string, name: string, hint = name) {
    const key = name + ':' + id;
    const cached = locals.get(key);
    if (cached) return cached;
    const binding = existing
      .find((node) => node.source.value === id)
      ?.specifiers.find(
        (item) =>
          item.type === 'ImportSpecifier' &&
          item.imported.type === 'Identifier' &&
          item.imported.name === name,
      );
    const local = binding?.local.name ?? getSafeIdentifier(hint, used);
    used.add(local);
    locals.set(key, local);
    const specifier = name === local ? name : `${name} as ${local}`;
    const clause = name === '*' ? specifier : `{ ${specifier} }`;
    imports.push(`import ${clause} from ${JSON.stringify(id)};\n`);
    return local;
  }
  return {
    use,
    has: (id: string, name: string) => locals.has(name + ':' + id),
    imports: () => imports.join(''),
  };
}

export type Injector = ReturnType<typeof createInjector>;

export interface RuntimeBinding {
  name: string;
  local: string;
  expression: string;
}
