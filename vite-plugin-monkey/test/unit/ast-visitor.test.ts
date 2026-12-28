import assert from 'node:assert/strict';
import { test } from 'vitest';
import vm from 'node:vm';
import { parseSync } from 'vite';
import type { Rolldown } from 'vite';
import { collectGrant } from '../../src/node/permissions/detect.ts';
import { grantNames } from '../../src/node/permissions/names.ts';
import { getProgramImportNodes } from '../../src/node/ast/imports.ts';
import { wrapChunk } from '../../src/node/modules/wrap.ts';
const context = {
  parse: (code, options) => parseSync('fixture.js', code, options).program,
} as Rolldown.PluginContext;

test('grant detection follows renamed imports and escaped APIs', () => {
  const code = String.raw`import { G\u004d as api } from '$';
    api.getValue('key'); w\u0069ndow.close(); G\u004d_setValue('key', 1);`;
  assert.deepEqual([...collectGrant(context, code)].sort(), [
    'GM.getValue',
    'GM_setValue',
    'window.close',
  ]);
});

test('local, hoisted and nested bindings do not request GM permissions', () => {
  const code = `
    function read(GM, GM_getValue, name) { GM[name](); return GM_getValue(); }
    function hoisted() { GM.getValue(); var GM; }
    { GM.getValue(); const GM = {}; }
    try {} catch (GM) { GM.getValue(); }
    const local = function GM_getValue() { return GM_getValue(); };
    const GM = {}; GM.getValue();
  `;
  assert.deepEqual([...collectGrant(context, code)], []);
});
test('renamed GM imports and guarded aliases retain their permissions', () => {
  const code = `
    import { GM as api, GM_setValue as save } from '$';
    api.getValue('key'); save('key', 1);
    const generated = (() => typeof GM !== 'undefined' ? GM : undefined)();
    generated.deleteValue('key');
  `;
  assert.deepEqual(
    [...collectGrant(context, code)].sort(),
    ['GM.deleteValue', 'GM.getValue', 'GM_setValue'].sort(),
  );
});
test('grant traversal distinguishes references from bindings and property names', () => {
  const code = `
    const object = { GM_deleteValue: 1 };
    object.GM_listValues;
    const { GM_setValue } = object;
    function GM_getTabs(GM_openInTab = GM_getValue) { return GM_info; }
    const shorthand = { GM_getResourceText };
    const computed = { [GM_getResourceURL]: true };
    object[GM_addStyle];
    GM.setValue('key', 1);
    userWindow.GM_xmlhttpRequest({});
  `;
  assert.deepEqual(
    [...collectGrant(context, code)].sort(),
    [
      'GM.setValue',
      'GM_getValue',
      'GM_info',
      'GM_getResourceText',
      'GM_getResourceURL',
      'GM_addStyle',
      'GM_xmlhttpRequest',
    ].sort(),
  );
});
test('each supported grant is detected independently through the sandbox', () => {
  for (const grant of grantNames) {
    const path = grant.replace(/^window\./, '');
    for (const sandbox of ['userWindow', 'window']) {
      const code = `globalThis.value = ${sandbox}.${path};`;
      assert.deepEqual([...collectGrant(context, code)], [grant], code);
    }
  }
});
test('grant detection follows static nested members, patterns and assignments', () => {
  const code = `
    import { userWindow as sandbox } from '$';
    const api = sandbox['GM'];
    const { GM: { 'getValue': read }, ['GM_setValue']: save = fallback } = sandbox;
    let remove;
    ({ deleteValue: remove } = api);
    sandbox.GM?.[\`listValues\`]();
    const { GM: alias } = sandbox;
    alias.notification('hello');
    window.GM_getTab();
  `;
  assert.deepEqual([...collectGrant(context, code)].sort(), [
    'GM.deleteValue',
    'GM.getValue',
    'GM.listValues',
    'GM.notification',
    'GM_getTab',
    'GM_setValue',
  ]);
});
test('local objects and unrelated destructured properties do not become GM namespaces', () => {
  const code = `
    function local(window, userWindow, GM) {
      const { GM_getValue, GM: api } = userWindow;
      const { deleteValue } = GM;
      window.GM_log(); api.getValue(); GM_getValue(); deleteValue();
    }
    const { info } = GM;
    const { document } = userWindow;
    info.getValue(); document.GM_log();
    other.GM.setValue(); window[key]();
  `;
  assert.deepEqual([...collectGrant(context, code)], ['GM.info']);
});
test.each(['userWindow.GM[key]()', 'const { [key]: read } = GM'])(
  'dynamic lookup requires explicit grants: %s',
  (code) => {
    assert.throws(
      () => collectGrant(context, code),
      /Cannot detect permissions/,
    );
    assert.deepEqual([...collectGrant(context, code, undefined, true)], []);
  },
);
test('import traversal handles literal and static template imports', () => {
  const nodes = getProgramImportNodes(
    context.parse(
      `import a from 'a'; import('b'); import(\`c\`); import(name); import(\`d\${name}\`);`,
    ),
  );
  assert.deepEqual(
    nodes.map((n) => n.value),
    ['a', 'b', 'c'],
  );
});
test('grant members match exact API objects and their generated aliases', () => {
  const code = `
    myGM.getValue('key');
    custom_GM.deleteValue('key');
    otherwindow.close();
    otheruserWindow.focus();
    const _GM = (() => typeof GM !== 'undefined' ? GM : undefined)();
    const sandbox = (() => window)();
    _GM['setValue']('key', 1);
    GM.getValues(['key']);
    sandbox.close();
    userWindow['focus']();
    window.onurlchange = () => {};
    (() => typeof GM !== 'undefined' ? GM : undefined)().getValue('key');
    (() => window)().GM_getValue('key');
  `;
  assert.deepEqual(
    [...collectGrant(context, code)].sort(),
    [
      'GM.setValue',
      'GM.getValues',
      'GM.getValue',
      'GM_getValue',
      'window.close',
      'window.focus',
      'window.onurlchange',
    ].sort(),
  );
});
test('redeclared var aliases retain provenance and static blocks isolate var bindings', () => {
  for (const code of [
    'var api = GM; var api; api.getValue();',
    'var api; var api = GM; api.getValue();',
    'class Example { static { var GM = {}; GM.getValue(); } } GM.getValue();',
  ])
    assert.deepEqual([...collectGrant(context, code)], ['GM.getValue']);
  const unrelated = '_GM.getValue(); sandbox.close(); _GM[name]();';
  assert.deepEqual([...collectGrant(context, unrelated)], []);
});
test('wrapper preserves nested awaits and top-level for-await', async () => {
  const code = await wrapChunk(`
    const x = await Promise.resolve(1);
    async function f() { return await Promise.resolve(2); }
    const g = async () => await Promise.resolve(3);
    class C { async method() { return await Promise.resolve(4); } }
    globalThis.result = [x, await f(), await g(), await new C().method()];
    for await (const item of [Promise.resolve(5)]) globalThis.result.push(item);
  `);
  const sandbox = vm.createContext({});
  await vm.runInContext(code!, sandbox);
  assert.deepEqual(Array.from(sandbox.result), [1, 2, 3, 4, 5]);
});
test('wrapper awaits disposal in a top-level block', async () => {
  const code = await wrapChunk(`
    {
      await using resource = {
        async [Symbol.asyncDispose]() { await 0; events.push('disposed'); }
      };
      events.push('body');
    }
    events.push('after');
  `);
  const events: string[] = [];
  await vm.runInNewContext(code!, { events });
  assert.deepEqual(events, ['body', 'disposed', 'after']);
});
test('plain using and nested await using keep the wrapper synchronous', async () => {
  const code = await wrapChunk(`
    using resource = null;
    async function nested() { await using local = null; }
  `);
  assert.equal(vm.runInNewContext(code!), undefined);
});
test.each([
  '(async () => 42)()',
  '(Promise.resolve({ value: 41 })).then(({ value }) => value + 1)',
  '(async () => 42)`tag`',
  '(null ?? (async () => 42))?.()',
  '(Promise.resolve(42))',
  '/* operand */ (async () => 42)()',
  'Promise.resolve(await (async () => 42)())',
])('wrapper preserves await operand %s', async (expression) => {
  const code = await wrapChunk(
    `const value = await ${expression}; globalThis.result = [value, typeof value];`,
  );
  const sandbox = vm.createContext({});
  await vm.runInContext(code!, sandbox);
  assert.deepEqual(Array.from(sandbox.result), [42, 'number']);
});

test('import traversal ignores empty and computed sources but visits nested imports', () => {
  const nodes = getProgramImportNodes(
    context.parse(
      [
        "import ''; import(''); import(``); import(42); import(null);",
        "import('prefix' + name); import(`prefix${name}`);",
        "import(import('nested')); function load() { return import('inside'); }",
      ].join('\n'),
    ),
  );
  assert.deepEqual(
    nodes.map(({ value }) => value),
    ['nested', 'inside'],
  );
});
