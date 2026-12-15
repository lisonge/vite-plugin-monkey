import assert from 'node:assert/strict';
import { test } from '../support/fixture.ts';

test('GM auto-imports are opt-in and respect local bindings and property keys', async ({
  project,
}) => {
  await project.write({
    'main.ts': `
      import { GM_info } from '$';
      const read = (GM_getValue: () => number) => GM_getValue();
      console.log(GM_info, read, window.GM_log, { GM_setValue: 1 });
      console.log({ GM }, GM_getValues(['answer']), unsafeWindow, userWindow);
    `,
    'plain.js': 'console.log(GM_getValue("answer"));',
  });
  const disabled = await project.serve();
  const plain = await (await fetch(disabled.origin + '/plain.js')).text();
  assert.doesNotMatch(plain, /import \{/);
  const { origin } = await project.serve({
    autoImportGmApi: true,
    nativeGlobals: { names: ['console'] },
  });
  const code = await (await fetch(origin + '/main.ts')).text();
  assert.match(code, /import \{ console \} from .*monkey-native-globals/);
  assert.match(
    code,
    /import \{ GM, unsafeWindow, userWindow, GM_getValues \} from .*client\/index.ts/,
  );
  assert.equal(code.match(/import \{ GM_info \}/g)?.length, 1);
});
