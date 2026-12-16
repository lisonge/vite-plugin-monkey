import { parseSync, Visitor, type ESTree } from 'vite';

const reservedBindings = new Set(
  'arguments eval await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
    ' ',
  ),
);

/** Include free references and nested scopes so generated bindings cannot capture them. */
export function createNameAllocator(ast?: ESTree.Program) {
  const used = new Set<string>();
  function collect(program: ESTree.Program) {
    new Visitor({
      Identifier(node) {
        used.add(node.name);
      },
    }).visit(program);
  }
  if (ast) collect(ast);

  return {
    reserveExpressions(expressions: string[]) {
      if (!expressions.length) return;
      const code = expressions.map((value) => '(' + value + '\n);').join('\n');
      collect(
        parseSync('expressions.js', code, { sourceType: 'module' }).program,
      );
    },
    allocate(base: string) {
      let name = base;
      let index = 0;
      while (reservedBindings.has(name) || used.has(name))
        name = base + ++index;
      used.add(name);
      return name;
    },
  };
}

export type NameAllocator = ReturnType<typeof createNameAllocator>;
