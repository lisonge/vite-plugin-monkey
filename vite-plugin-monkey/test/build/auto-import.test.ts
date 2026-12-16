import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from '../support/fixture.ts';

test('auto-imported GM APIs use the sandbox and only request retained grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `
      import { GM_setValue } from '$';
      const GM_log = () => 'local';
      GM_setValue(GM_log(), GM_getValue('seed') + 1);
      if (false) GM_deleteValue('unused');
      globalThis.load = () => import('./lazy.js');
    `,
    'lazy.js': `
      export const value = await GM.getValue('lazy');
      export const windows = [userWindow, unsafeWindow];
    `,
  });
  const script = await project.buildScript({ autoImportGmApi: true });
  const calls: unknown[] = [];
  const context = vm.createContext({
    GM_getValue: () => 41,
    GM_setValue: (...args: unknown[]) => calls.push(args),
    GM: { getValue: async (key: string) => key },
    window: {},
    unsafeWindow: {},
  });
  await vm.runInContext(script.code, context);
  assert.deepEqual(calls, [['local', 42]]);
  const lazy = await context.load();
  assert.equal(lazy.value, 'lazy');
  assert.equal(lazy.windows[0], context.window);
  assert.equal(lazy.windows[1], context.unsafeWindow);
  assert.deepEqual(
    [...script.code.matchAll(/@grant\s+(\S+)/g)]
      .map((match) => match[1])
      .sort(),
    ['GM.getValue', 'GM_getValue', 'GM_setValue', 'unsafeWindow'],
  );
});

test('CommonJS dependencies retain only requested GM exports', async ({
  project,
}) => {
  await project.write({
    'main.js': "import { value } from './dep.cjs'; globalThis.result = value;",
    'dep.cjs':
      "exports.value = GM_getValue('answer') + GM.getValue('other'); userWindow.focus();",
  });
  const script = await project.buildScript({ autoImportGmApi: true });
  const context = vm.createContext({
    GM_getValue: () => 40,
    GM: { getValue: () => 2 },
    window: { focus() {} },
  });
  vm.runInContext(script.code, context);
  assert.equal(context.result, 42);
  assert.match(script.code, /@grant\s+GM_getValue/);
  assert.match(script.code, /@grant\s+GM\.getValue/);
  assert.match(script.code, /@grant\s+window\.focus/);
  assert.doesNotMatch(script.code, /GM_setValue/);
});

test.for([false, true, 'terser'] as const)(
  'lazy GM namespace and window assignments retain grants: minify=%s',
  async (minify, { project }) => {
    if (minify === 'terser') await project.linkDependencies(['terser']);
    await project.write({
      'main.js': "globalThis.load=()=>import('./lazy.js');",
      'lazy.js':
        "import {GM,userWindow} from '$';export function call(){userWindow.close();return GM.getValue('seed')}",
    });
    const script = await project.buildScript({}, { build: { minify } });
    assert.deepEqual(
      [...script.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]).sort(),
      ['GM.getValue', 'window.close'],
    );
  },
);
