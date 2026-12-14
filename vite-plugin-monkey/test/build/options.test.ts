import assert from 'node:assert/strict';
import vm from 'node:vm';
import type { Userscript } from '../../src/node/config/types.ts';
import { test } from '../support/fixture.ts';

test('application code can transform dynamically imported raw resources', async ({
  project,
}) => {
  await project.write({
    'main.js': `import('fixture-data').then(m=>globalThis.done(m.default.toUpperCase()));`,
  });
  const result = await project.buildScript({
    externalResources: {
      'fixture-data': {
        url: 'https://example.test/data.bin',
        loader: 'raw',
      },
    },
  });
  const done = Promise.withResolvers<string>();
  vm.runInNewContext(result.code, {
    GM_getResourceText: () => 'hello',
    done: done.resolve,
  });
  assert.equal(await done.promise, 'HELLO');
  assert.match(
    result.code,
    /@resource\s+resource:fixture-data\s+https:\/\/example.test\/data.bin/,
  );
  assert.match(result.code, /@grant\s+GM_getResourceText/);
});

test('custom CSS injection replaces the default and deduplicates lazy imports', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css'; console.log('entry'); import('./style.css'); import('./lazy.css');`,
    'style.css': '.base { color: red; }',
    'lazy.css': '.lazy { color: blue; }',
  });
  const result = await project.buildScript({
    userscript: { grant: 'none' },
    cssInject: (css) => console.log(css),
  });
  assert.match(result.code, /@grant\s+none/);
  assert.doesNotMatch(result.code, /GM_addStyle/);
  const events: string[] = [];
  vm.runInNewContext(result.code, {
    console: { log: (text: string) => events.push(text) },
  });
  assert.equal(events.length, 3);
  assert.match(events[0], /\.base/);
  assert.equal(events[1], 'entry');
  assert.match(events[2], /\.lazy/);
});

test('cssInject function expressions handle CSS Modules and external styles', async ({
  project,
}) => {
  await project.write({
    'main.js': `import styles from './panel.module.css'; import 'theme'; globalThis.name = styles.panel;`,
    'panel.module.css': '.panel { color: red; }',
  });
  const result = await project.buildScript({
    externalResources: {
      theme: { url: 'https://example.test/theme.css', loader: 'css' },
    },
    cssInject: function (css) {
      console.log(css);
    },
  });
  assert.doesNotMatch(result.code, /GM_addStyle/);
  const styles: string[] = [];
  const context = vm.createContext({
    console: { log: (css: string) => styles.push(css) },
    GM_getResourceText: () => '.theme {}',
  });
  vm.runInContext(result.code, context);
  assert.equal(styles.length, 2);
  assert.ok(styles.some((css) => css.includes('.' + context.name)));
  assert.ok(styles.includes('.theme {}'));
});

test('CSS injection expressions run in the userscript and contribute grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css';`,
    'style.css': 'body { color: red; }',
  });
  const prefix = '/* "custom" */';
  const result = await project.buildScript({
    cssInject: `css => GM_addStyle(${JSON.stringify(prefix)} + css)`,
  });
  assert.match(result.code, /@grant\s+GM_addStyle/);
  const styles: string[] = [];
  vm.runInNewContext(result.code, {
    GM_addStyle: (css: string) => styles.push(css),
  });
  assert.equal(styles.length, 1);
  assert.ok(styles[0].startsWith(prefix));
  assert.match(styles[0], /body/);
});

test('default CSS injection falls back to the DOM without GM_addStyle', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css';`,
    'style.css': 'body { color: red; }',
  });
  const result = await project.buildScript();
  const styles: string[] = [];
  vm.runInNewContext(result.code, {
    document: {
      createElement: (tag: string) => {
        assert.equal(tag, 'style');
        return { append: (css: string) => styles.push(css) };
      },
      documentElement: { appendChild: (style: unknown) => style },
    },
  });
  assert.equal(styles.length, 1);
  assert.match(styles[0], /body/);
});

test('none rejects APIs discovered in production', async ({ project }) => {
  await project.write({
    'main.js': `import {GM_getValue} from '$'; globalThis.answer=GM_getValue('answer');`,
  });
  await assert.rejects(
    project.buildScript({ userscript: { grant: 'none' } }),
    /userscript.grant none conflicts/,
  );
});

test('application objects with API suffixes do not require grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `
      const myGM = { getValue() { return globalThis.seed; } };
      const custom_GM = { deleteValue() { return globalThis.seed + 1; } };
      const otherwindow = { close() { return globalThis.seed + 2; } };
      globalThis.services = [myGM, custom_GM, otherwindow];
      globalThis.result = [myGM.getValue(), custom_GM.deleteValue(), otherwindow.close()];
    `,
  });
  const result = await project.buildScript({ userscript: { grant: 'none' } });
  assert.match(result.code, /@grant\s+none/);
  const context = vm.createContext({ seed: 40 });
  vm.runInContext(result.code, context);
  assert.deepEqual(Array.from(context.result), [40, 41, 42]);
});

test.for([false, true])(
  'local GM parameters do not require permissions with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `
    globalThis.read = function (GM, GM_getValue, name) {
      return [GM.getValue(), GM[name](), GM_getValue()];
    };
  `,
    });
    const result = await project.buildScript(
      { userscript: { grant: 'none' } },
      { build: { minify } },
    );
    assert.match(result.code, /@grant\s+none/);
    const context = vm.createContext({});
    vm.runInContext(result.code, context);
    assert.deepEqual(
      Array.from(context.read({ getValue: () => 1 }, () => 2, 'getValue')),
      [1, 1, 2],
    );
  },
);

test.for([false, true])(
  'redeclared GM aliases require grants with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js':
        'var api = GM; var api; globalThis.value = api.getValue("key");',
    });
    await assert.rejects(
      project.buildScript(
        { userscript: { grant: 'none' } },
        { build: { minify } },
      ),
      /GM.getValue/,
    );
    const result = await project.buildScript({}, { build: { minify } });
    assert.match(result.code, /@grant\s+GM.getValue/);
  },
);

test('dynamic API lookup requires an array or callback', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "import {GM} from '$'; globalThis.result=GM[globalThis.method]('key');",
  });
  await assert.rejects(project.buildScript(), /Cannot detect permissions/);
  const result = await project.buildScript({
    userscript: { grant: ['GM.getValue'] },
  });
  assert.match(result.code, /@grant\s+GM.getValue/);
});
test('grant callbacks can supplement static detection for dynamic access and filter grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { GM, GM_setValue, unsafeWindow, userWindow } from '$';
      GM_setValue('key', GM[globalThis.method]('key'));
      globalThis.result = [unsafeWindow, userWindow[globalThis.key]];`,
  });
  const script = await project.buildScript({
    userscript: {
      grant(grants) {
        assert.deepEqual(grants.sort(), ['GM_setValue', 'unsafeWindow']);
        return [
          ...grants.filter((name) => name !== 'unsafeWindow'),
          'GM.getValue',
          'GM_setValue',
        ];
      },
    },
  });
  assert.deepEqual(
    [...script.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]),
    ['GM.getValue', 'GM_setValue'],
  );
});

test('grant callbacks omit resources removed by tree shaking', async ({
  project,
}) => {
  await project.write({
    'main.js': "if (false) import('remote'); globalThis.loaded = true;",
  });
  const script = await project.buildScript({
    externalResources: {
      remote: { url: 'https://example.test/data.txt', loader: 'raw' },
    },
    userscript: { grant: (grants) => (grants.length ? grants : 'none') },
  });
  assert.match(script.code, /@grant\s+none/);
  assert.doesNotMatch(script.code, /@resource|GM_getResourceText/);
});

test.for([
  [
    'raw',
    "import x from 'remote?raw'; globalThis.x = x;",
    'GM_getResourceText',
  ],
  [
    'asset',
    "import x from './icon.svg?url'; globalThis.x = x;",
    'GM_getResourceURL',
  ],
  [
    'worker',
    "import W from './worker.js?worker'; globalThis.w = new W();",
    'GM_getResourceURL',
  ],
  ['import', "globalThis.load = () => import('lib');", 'GM_getResourceText'],
] as const)(
  'resource grants are mandatory for arrays and callbacks: %s',
  async ([, source, required], { project }) => {
    await project.write({
      'main.js': source,
      'icon.svg': '<svg/>',
      'worker.js': 'postMessage(1);',
    });
    const options = {
      assetPublicPath: 'https://example.test/',
      externalResources: { 'remote?raw': { url: 'https://example.test/data' } },
      externalImports: {
        lib: { url: 'https://example.test/lib.js', resource: true },
      },
    };
    for (const grant of [
      [],
      () => [],
      'none',
    ] satisfies Userscript['grant'][]) {
      await assert.rejects(
        project.buildScript({ ...options, userscript: { grant } }),
        new RegExp(required),
      );
    }
    const script = await project.buildScript({
      ...options,
      userscript: { grant: [required] },
    });
    assert.match(script.code, new RegExp('@grant\\s+' + required));
  },
);

test('a CSS module ID in a string does not request a style grant', async ({
  project,
}) => {
  await project.write({ 'main.js': "globalThis.msg = 'virtual:monkey-css';" });
  const script = await project.buildScript();
  assert.doesNotMatch(script.code, /GM_addStyle/);
});

test('grant callbacks cannot remove required resource permissions', async ({
  project,
}) => {
  await project.write({
    'main.js': `import data from 'remote';
      globalThis.data = data;
      globalThis.load = () => import('lib');`,
  });
  const options = {
    externalResources: {
      remote: { url: 'https://example.test/data.png', loader: 'url' as const },
    },
    externalImports: {
      lib: { url: 'https://example.test/lib.js', resource: true },
    },
  };
  for (const missing of ['GM_getResourceURL', 'GM_getResourceText']) {
    await assert.rejects(
      project.buildScript({
        ...options,
        userscript: {
          grant(grants) {
            assert.ok(grants.includes('GM_getResourceURL'));
            assert.ok(grants.includes('GM_getResourceText'));
            return grants.filter((name) => name !== missing);
          },
        },
      }),
      new RegExp('userscript.grant callback must include ' + missing),
    );
  }
});
test.for([false, true])(
  'literal API lookup is detected with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js':
        "import {GM} from '$'; globalThis.result=GM['getValue']('key');",
    });
    assert.match(
      (await project.buildScript({}, { build: { minify } })).code,
      /@grant\s+GM.getValue/,
    );
  },
);
