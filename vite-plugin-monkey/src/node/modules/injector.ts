import type { NameAllocator } from '../ast/names.ts';

/** Share the module's identifier set so later namespace allocation sees new bindings. */
export function createInjector(names: NameAllocator) {
  const locals = new Map<string, string>();
  const imports: string[] = [];
  function use(id: string, name: string, hint = name) {
    const key = name + ':' + id;
    const cached = locals.get(key);
    if (cached) return cached;
    const local = names.allocate(hint);
    locals.set(key, local);
    const specifier = name === local ? name : `${name} as ${local}`;
    const clause = name === '*' ? specifier : `{ ${specifier} }`;
    imports.push(`import ${clause} from ${JSON.stringify(id)};\n`);
    return local;
  }
  return {
    use,
    imports: () => imports.join(''),
  };
}

export type Injector = ReturnType<typeof createInjector>;
