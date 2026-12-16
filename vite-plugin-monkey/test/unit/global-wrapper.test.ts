import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from 'vitest';
import { wrapChunk } from '../../src/node/modules/wrap.ts';
const render = (code: string, globals: Record<string, string>) =>
  wrapChunk(code, '', globals);

test('globals are read before namespace conversion and keep live bindings and helper isolation', async () => {
  const code = await render(
    `import first from 'first'; import * as firstNamespace from 'first';
       import second from 'second'; import * as secondNamespace from 'second';
       events.push('entry');
       globalThis.read = () => [first, firstNamespace.value, second, secondNamespace.value, typeof namespace, typeof namespace1];`,
    {
      first: `namespace.lookup('first')`,
      second: `namespace.lookup('second')`,
    },
  );
  assert.ok(code);
  assert.match(code, /^\(function \(_rt,first\d*,second\d*\)/);
  assert.equal(code.match(/_rt\.esm\(/g)?.length, 2);
  assert.equal(code.match(/Reflect\.ownKeys/g)?.length, 1);
  const events: string[] = [];
  const first = { default: 'initial', value: 1 };
  const second = { value: 2 };
  const libraries = { first, second };
  const globals = Object.fromEntries(
    Object.entries(libraries).map(([name, value]) => [
      name,
      new Proxy(value, {
        ownKeys(target) {
          events.push('wrap:' + name);
          return Reflect.ownKeys(target);
        },
      }),
    ]),
  );
  const context = vm.createContext({
    events,
    namespace: {
      lookup(name: string) {
        events.push('lookup:' + name);
        return globals[name];
      },
    },
  });
  vm.runInContext(code, context);
  assert.deepEqual(events, [
    'lookup:first',
    'lookup:second',
    'wrap:second',
    'entry',
  ]);
  assert.deepEqual(Array.from(context.read()), [
    'initial',
    1,
    globals.second,
    2,
    'object',
    'undefined',
  ]);
  first.default = 'updated';
  first.value = 3;
  second.value = 4;
  assert.deepEqual(Array.from(context.read()), [
    'updated',
    3,
    globals.second,
    4,
    'object',
    'undefined',
  ]);
  assert.deepEqual(Object.keys(first), ['default', 'value']);
  assert.deepEqual(Object.keys(second), ['value']);
});

test('a single default read reuses a later namespace adapter', async () => {
  const code = await render(
    `import { answer } from 'lib';
     import value from 'lib';
     import * as ns from 'other';
     globalThis.read = () => [value, answer, ns];`,
    { lib: 'Lib', other: 'Other' },
  );
  assert.equal(code.match(/_rt\.esm\(/g)?.length, 2);
  assert.doesNotMatch(code, /_rt\.default\(|typeof lib/);
  const Lib = { answer: 1 };
  const Other = { default: 2 };
  const context = vm.createContext({ Lib, Other });
  vm.runInContext(code, context);
  Object.assign(Lib, { answer: 3, default: 'later' });
  assert.deepEqual(Array.from(context.read()), [Lib, 3, Other]);
});

test('namespace imports reuse globals with a default key without reading it', async () => {
  const code = await render(
    `import * as ns from 'lib'; globalThis.result = ns;`,
    { lib: 'Lib' },
  );
  for (const Lib of [
    ...[undefined, null, false, 0].map((value) => ({ default: value })),
    Object.create({ default: 1 }),
    Object.defineProperty({}, 'default', {
      get() {
        throw new Error('unexpected default read');
      },
    }),
  ]) {
    const context = vm.createContext({ Lib });
    vm.runInContext(code, context);
    assert.equal(context.result, Lib);
  }
});

test('namespace fallback stores a plain default and keeps named exports live', async () => {
  const code = await render(
    `import * as ns from 'lib'; globalThis.result = ns;`,
    { lib: 'Lib' },
  );
  const Lib = { answer: 1 };
  const context = vm.createContext({ Lib });
  vm.runInContext(code, context);
  assert.deepEqual(Object.keys(context.result), ['default', 'answer']);
  assert.deepEqual(Object.getOwnPropertyDescriptor(context.result, 'default'), {
    value: Lib,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  Object.assign(Lib, { default: 'later', answer: 2 });
  assert.equal(context.result.default, Lib);
  assert.equal(context.result.answer, 2);
});

test('default and named imports read live values without enumerating the global', async () => {
  const code = await render(
    `import value from 'lib';
     import { default as alias, answer } from 'lib';
     globalThis.read = () => [value, alias, answer];`,
    { lib: 'lookup()' },
  );
  assert.doesNotMatch(code, /namespace|Reflect\.ownKeys/);
  assert.equal(code.match(/_rt\.default\(/g)?.length, 2);
  let reads = 0;
  const library = new Proxy<{ default?: unknown; answer: number }>(
    { answer: 42 },
    {
      ownKeys() {
        throw new Error('unexpected enumeration');
      },
    },
  );
  const context = vm.createContext({
    lookup() {
      reads++;
      return library;
    },
  });
  vm.runInContext(code, context);
  assert.equal(context.read()[0], library);
  for (const value of [undefined, null, false, 0, 'updated']) {
    library.default = value;
    assert.deepEqual(Array.from(context.read()), [value, value, 42]);
  }
  assert.equal(reads, 1);
});

test('one default read needs no runtime and respects local Object bindings', async () => {
  const code = await render(
    `import { default as value } from 'lib';
     globalThis.read = Object => value;`,
    { lib: 'Lib' },
  );
  assert.doesNotMatch(code, /_rt|Reflect\.ownKeys/);
  for (const Lib of [
    null,
    undefined,
    0,
    'text',
    { default: null },
    { default: 42 },
  ]) {
    const context = vm.createContext({ Lib });
    vm.runInContext(code, context);
    assert.equal(
      context.read(),
      Lib && typeof Lib === 'object' ? Lib.default : Lib,
    );
  }
});

test('namespace member calls and tags retain their namespace receiver', async () => {
  const code = await render(
    `
    import * as namespace from 'lib';
    globalThis.namespace = namespace;
    globalThis.result = [namespace.receiver(), namespace.receiver\`tag\`];
  `,
    { lib: 'FixtureLib' },
  );
  assert.ok(code);
  const context = vm.createContext({
    FixtureLib: {
      receiver() {
        return this;
      },
    },
  });
  vm.runInContext(code, context);
  assert.equal(context.result[0], context.namespace);
  assert.equal(context.result[1], context.namespace);
});

test('repeated static imports evaluate one global expression and share a namespace', async () => {
  const code = await render(
    `
    import value from 'lib';
    import { answer } from 'lib';
    import * as first from 'lib';
    import * as second from 'lib';
    globalThis.result = [value, answer, first === second];
  `,
    { lib: 'lookup()' },
  );
  assert.ok(code);
  const library = { answer: 42 };
  let reads = 0;
  const context = vm.createContext({
    lookup() {
      reads++;
      return library;
    },
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(context.result), [library, 42, true]);
  assert.equal(reads, 1);
});

test('dynamic and static global imports share one namespace', async () => {
  const code = await render(
    `import * as ns from 'lib';
 globalThis.read=async(externalModule)=>[ns===await import('lib'),(await import('lib')).answer,externalModule];`,
    { lib: 'lookup()' },
  );
  let calls = 0;
  const context = vm.createContext({
    lookup() {
      calls++;
      return { answer: 42 };
    },
  });
  vm.runInContext(code, context);
  assert.deepEqual(Array.from(await context.read(7)), [true, 42, 7]);
  assert.equal(calls, 1);
});
test('native dynamic imports preserve options alongside globals', async () => {
  const code = await render(
    `import { answer } from 'lib'; globalThis.load=()=>[answer,import('https://example.test/data.json', { with: { type: 'json' } })];`,
    { lib: 'Library' },
  );
  assert.match(code, /import\(['"]https:.*with:.*json/);
});
test('unknown and computed imports are reported', async () => {
  await assert.rejects(
    render("import {answer} from 'unknown'; console.log(answer)", {}),
    /Unresolved module/,
  );
  await assert.rejects(
    render('import(globalThis.name)', {}),
    /statically known import/,
  );
});
