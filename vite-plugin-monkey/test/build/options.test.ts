import assert from 'node:assert/strict';
import vm from 'node:vm';
import type { InlineConfig } from 'vite';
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

test('local CSS deduplicates resolved modules, not text,', async ({
  project,
}) => {
  const style = '.same { color: red; }';
  await project.write({
    'main.js': `import './a.css';
        import './b.css';
        globalThis.load = () => Promise.all([import('./dir/../a.css'), import('./b.css'),
          import('./lazy.css'), import('./lazy.css'), import('./empty.css')]);`,
    'a.css': style,
    'b.css': style,
    'lazy.css': style,
    'empty.css': '',
  });
  const script = await project.buildScript({});
  const styles: string[] = [];
  const context = vm.createContext({
    GM_addStyle: (css: string) => styles.push(css),
  });
  vm.runInContext(script.code, context);
  assert.equal(styles.length, 2);
  assert.equal(styles[0], styles[1]);
  const pending = context.load();
  assert.equal(styles.length, 3);
  await Promise.all([pending, context.load()]);
  assert.deepEqual(styles, Array(3).fill(styles[0]));
  assert.doesNotMatch(script.code, /new Set|Missing module registration|Cache/);
  assert.match(script.code, /_rt\.css\([^,]+, \d+\)/);
});

test.for([false, true])(
  'the runtime factory keeps CSS injectors strict inside a sloppy wrapper with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js':
        "import './base.css'; globalThis.load = () => import('theme');",
      'base.css': '.local { color: red; }',
    });
    const script = await project.buildScript(
      {
        cssInject: 'function (text) { css(text, this === undefined) }',
        externalResources: { theme: { url: 'https://example.test/theme.css' } },
      },
      { build: { minify } },
    );
    if (!minify) {
      assert.match(
        script.code,
        /\}\)\(\(\(\) => \{\s*"use strict";\s*const css1 = async/,
      );
      assert.match(script.code, /css: css1,/);
      assert.match(
        script.code,
        /cssResource: \(name, text = GM_getResourceText\(name\)\) => \(css1\(text\), text\)/,
      );
      assert.doesNotMatch(
        script.code,
        /css: \(\(\) =>|async \(value\) => \{\s*"use strict"/,
      );
    }
    const calls: [string, boolean][] = [];
    const context = vm.createContext({
      css: (text: string, strict: boolean) => calls.push([text, strict]),
      GM_getResourceText: () => '.theme{}',
    });
    vm.runInContext(
      `(function () { var dependency = {};\n${script.code}\n})();`,
      context,
    );
    assert.equal((await context.load()).default, '.theme{}');
    assert.deepEqual(
      calls.map(([, strict]) => strict),
      [true, true],
    );
    assert.match(calls[0][0], /\.local/);
  },
);

test('one static stylesheet omits IDs, resource loading and caches', async ({
  project,
}) => {
  await project.write({
    'main.js': "import './base.css';",
    'base.css': '.once { color: red; }',
  });
  const script = await project.buildScript();
  assert.match(script.code, /_rt\.css\("[^"]*\.once[^"]*"\)/);
  assert.match(
    script.code,
    /css: async \(value\) => void .*GM_addStyle\(value\).*\.append\(value\)/,
  );
  assert.doesNotMatch(
    script.code,
    /loaded|GM_getResourceText|cssResource|\.resource\b|typeof id|new Map/,
  );
});

test('an inlined GM reader stays on the direct path for one static CSS resource', async ({
  project,
}) => {
  await project.write({ 'main.js': "import 'theme';" });
  const script = await project.buildScript({
    externalResources: { theme: { url: 'https://example.test/theme.css' } },
  });
  assert.doesNotMatch(
    script.code,
    /loaded|\.resource\b|typeof id|cssResource|const css = async/,
  );
  const styles: string[] = [];
  vm.runInNewContext(script.code, {
    GM_getResourceText: (name: string) => name,
    GM_addStyle: (css: string) => styles.push(css),
  });
  assert.deepEqual(styles, ['resource:theme']);
});

test('CSS aliases drop their unused GM reader but preserve explicit imports', async ({
  project,
}) => {
  const resource = { name: 'same', url: 'https://example.test/base.css' };
  for (const explicit of [false, true]) {
    await project.write({
      'main.js': `import 'theme'; import 'alias';
      ${explicit ? "import {GM_getResourceText} from '$'; globalThis.read = GM_getResourceText;" : ''}`,
    });
    const script = await project.buildScript({
      externalResources: { theme: resource, alias: resource },
    });
    if (!explicit) assert.doesNotMatch(script.code, /_GM_getResourceText/);
    let reads = 0;
    const styles: string[] = [];
    const context = vm.createContext({
      GM_getResourceText: () => {
        reads++;
        return '.shared{}';
      },
      GM_addStyle: (css: string) => styles.push(css),
    });
    vm.runInContext(script.code, context);
    assert.equal(reads, 1);
    assert.deepEqual(styles, ['.shared{}']);
    if (explicit) assert.equal(context.read, context.GM_getResourceText);
  }
});

test('numeric resource names and local CSS IDs use separate cache keys', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './base.css';
      import theme from 'theme';
      globalThis.text = theme;
      globalThis.load = () => Promise.all([import('./base.css'), import('theme')]);`,
    'base.css': '.local { color: blue; }',
  });
  const script = await project.buildScript({
    externalResources: {
      theme: { name: '0', url: 'https://example.test/theme.css' },
    },
  });
  assert.match(script.code, /_rt\.cssResource\("0"\)/);
  assert.equal(script.code.match(/const loaded = /g)?.length, 1);
  assert.doesNotMatch(script.code, /\.resource\b|new Map/);
  const styles: string[] = [];
  let reads = 0;
  const context = vm.createContext({
    GM_getResourceText: () => {
      reads++;
      return '.remote{}';
    },
    GM_addStyle: (css: string) => styles.push(css),
  });
  vm.runInContext(script.code, context);
  assert.equal(context.text, '.remote{}');
  assert.equal((await context.load())[1].default, '.remote{}');
  assert.equal(reads, 1);
  assert.equal(styles.length, 2);
  assert.match(styles[0], /\.local/);
  assert.equal(styles[1], '.remote{}');
});

test('static external CSS uses direct reads with and without a default binding', async ({
  project,
}) => {
  await project.write({
    'main.js': `import 'base'; import theme from 'theme'; globalThis.theme = theme;`,
  });
  const script = await project.buildScript({
    externalResources: {
      base: { url: 'https://example.test/base.css' },
      theme: { url: 'https://example.test/theme.css' },
    },
  });
  assert.match(
    script.code,
    /_rt\.css\(_GM_getResourceText\("resource:base"\)\)/,
  );
  assert.doesNotMatch(
    script.code,
    /cssLoader|cssResource|\.resource\b|__proto__|text\/css|const loaded|typeof id/,
  );
  const styles: string[] = [];
  const context = vm.createContext({
    GM_getResourceText: (name: string) => name,
    GM_addStyle: (css: string) => styles.push(css),
  });
  vm.runInContext(script.code, context);
  assert.deepEqual(styles, ['resource:base', 'resource:theme']);
  assert.equal(context.theme, styles[1]);
});

test('lazy external CSS only caches the import promise', async ({
  project,
}) => {
  await project.write({
    'main.js': `globalThis.load = () => import('theme');`,
  });
  const script = await project.buildScript({
    externalResources: { theme: { url: 'https://example.test/theme.css' } },
  });
  assert.doesNotMatch(
    script.code,
    /__proto__|text\/css|const loaded|\.resource\b|\bcss:|_rt\.css\(/,
  );
  assert.match(script.code, /_rt\.cssResource\("resource:theme"\)/);
  assert.equal(script.code.match(/\.then\(/g)?.length, 1);
  let reads = 0;
  const styles: string[] = [];
  const context = vm.createContext({
    GM_getResourceText: () => {
      reads++;
      return '.theme{}';
    },
    GM_addStyle: (css: string) => styles.push(css),
  });
  vm.runInContext(script.code, context);
  assert.equal(reads, 0);
  const first = context.load();
  const second = context.load();
  assert.equal(await first, await second);
  assert.equal((await first).default, '.theme{}');
  assert.equal(reads, 1);
  assert.deepEqual(styles, ['.theme{}']);
});

test.for([false, true])(
  'a lazy CSS resource can load before its static aliases in another chunk with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `globalThis.load = () => import('theme'); globalThis.panel = () => import('./panel.js');`,
      'panel.js': `import 'theme'; export { default } from 'alias';`,
    });
    const resource = { name: 'shared', url: 'https://example.test/theme.css' };
    const script = await project.buildScript(
      {
        externalResources: { theme: resource, alias: resource },
      },
      { build: { minify } },
    );
    const reads: string[] = [];
    const styles: string[] = [];
    const context = vm.createContext({
      GM_getResourceText: (name: string) => {
        reads.push(name);
        return '.theme{}';
      },
      GM_addStyle: (css: string) => styles.push(css),
    });
    vm.runInContext(script.code, context);
    assert.deepEqual(reads, []);
    assert.equal((await context.load()).default, '.theme{}');
    assert.equal((await context.panel()).default, '.theme{}');
    assert.deepEqual(reads, ['shared']);
    assert.deepEqual(styles, ['.theme{}']);
  },
);

test('extracted, local and external CSS share one injector', async ({
  project,
}) => {
  await project.write({
    'main.js': `import styles from './panel.module.css';
        import './base.css';
        import 'theme';
        globalThis.panel = styles.panel;
        globalThis.load = () => import('duplicate');
        globalThis.theme = () => import('theme');`,
    'panel.module.css': '.panel { color: red; }',
    'base.css': '.base { color: blue; }',
  });
  const script = await project.buildScript({
    externalResources: {
      theme: { url: 'https://example.test/theme.css' },
      duplicate: { url: 'https://example.test/duplicate.css' },
    },
  });
  assert.equal(script.code.match(/createElement\("style"\)/g)?.length, 1);
  assert.match(script.code, /const css = async/);
  assert.match(script.code, /return \{\s*css,\s*cssResource:/);
  assert.match(script.code, /_rt\.cssResource\("resource:theme"\)/);
  assert.doesNotMatch(script.code, /typeof id|\.css\(null|this\.css/);
  assert.doesNotMatch(script.code, /virtual:monkey-|virtual_monkey_/);
  assert.match(
    script.code,
    /function\(_rt\)\s*\{\s*"use strict";\s*_rt\.css\(/,
  );
  assert.doesNotMatch(script.code, /\._css\b/);
  assert.doesNotMatch(script.code, /Missing module registration/);
  assert.match(script.code, /@grant\s+GM_addStyle/);
  const styles: string[] = [];
  const reads: string[] = [];
  const context = vm.createContext({
    GM_addStyle: (css: string) => styles.push(css),
    GM_getResourceText: (name: string) => {
      reads.push(name);
      return name === 'resource:theme' ? '.theme {}' : styles[1];
    },
  });
  vm.runInContext(script.code, context);
  assert.equal(styles.length, 3);
  assert.ok(styles[0].includes('.' + context.panel));
  assert.match(styles[1], /\.base/);
  assert.equal(styles[2], '.theme {}');
  assert.equal((await context.theme()).default, styles[2]);
  assert.equal(styles.length, 3);
  assert.equal((await context.load()).default, styles[1]);
  await context.load();
  assert.equal(styles.length, 4);
  assert.equal(styles[3], styles[1]);
  assert.deepEqual(reads, ['resource:theme', 'resource:duplicate']);
});

test.for([false, true])(
  'CSS injector parameters and globals stay isolated from entry locals with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import './base.css';
        const _css = 1, GM_addStyle = 2, document = 3, Set = 4, add = 5;
        globalThis.locals = [_css, GM_addStyle, document, Set, add];
        globalThis.load = () => import('./lazy.css');`,
      'base.css': '.base { color: blue; }',
      'lazy.css': '.lazy { color: red; }',
    });
    for (const cssInject of [undefined, 'add']) {
      const script = await project.buildScript(
        { cssInject },
        { build: { minify } },
      );
      const styles: string[] = [];
      const context = vm.createContext({
        [cssInject ?? 'GM_addStyle']: (css: string) => styles.push(css),
      });
      vm.runInContext(script.code, context);
      assert.deepEqual(Array.from(context.locals), [1, 2, 3, 4, 5]);
      assert.equal(styles.length, 1);
      assert.match(styles[0], /\.base/);
      await context.load();
      assert.equal(styles.length, 2);
      assert.match(styles[1], /\.lazy/);
    }
  },
);

test('extracted CSS alone runs before the entry without a module registry', async ({
  project,
}) => {
  await project.write({
    'main.js': `import styles from './panel.module.css';
      const _css = styles.panel;
      events.push(_css);`,
    'panel.module.css': '.panel { color: red; }',
  });
  const script = await project.buildScript();
  assert.doesNotMatch(script.code, /Missing module registration/);
  const events: string[] = [];
  vm.runInNewContext(script.code, {
    events,
    GM_addStyle: (css: string) => events.push(css),
  });
  assert.equal(events.length, 2);
  assert.ok(events[0].includes('.' + events[1]));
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

test('cssInject method shorthand runs unbound with the userscript grants', async ({
  project,
}) => {
  await project.write({
    'main.js': "import './style.css';",
    'style.css': '.custom { color: red; }',
  });
  const GM_log: typeof import('$').GM_log = () =>
    assert.fail('cssInject ran during the build');
  const result = await project.buildScript({
    cssInject(css) {
      GM_log(css, this);
    },
  });
  assert.match(result.code, /@grant\s+GM_log/);
  assert.doesNotMatch(result.code, /@grant\s+GM_addStyle/);
  const calls: [string, unknown][] = [];
  vm.runInNewContext(result.code, {
    GM_log: (css: string, receiver: unknown) => calls.push([css, receiver]),
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /\.custom/);
  assert.equal(calls[0][1], undefined);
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

function captureWarnings(warnings: string[]): InlineConfig {
  return {
    build: {
      rolldownOptions: {
        onwarn(warning) {
          warnings.push(warning.message);
        },
      },
    },
  };
}

test.for([undefined, 'none', 'callback'] as const)(
  'default CSS injection falls back to the DOM without GM_addStyle with grant=%s',
  async (mode, { project }) => {
    await project.write({
      'main.js': `import './style.css';
      const document = null;
      globalThis.localDocument = document;`,
      'style.css': 'body { color: red; }',
    });
    const warnings: string[] = [];
    let calls = 0;
    const grant: Userscript['grant'] =
      mode === 'callback'
        ? (grants) => {
            calls++;
            assert.deepEqual(grants, ['GM_addStyle']);
            return 'none';
          }
        : mode;
    const result = await project.buildScript(
      { userscript: { grant } },
      captureWarnings(warnings),
    );
    assert.equal(calls, mode === 'callback' ? 1 : 0);
    assert.deepEqual(warnings, []);
    if (grant !== undefined) {
      assert.match(result.code, /@grant\s+none/);
      assert.doesNotMatch(result.code, /@grant\s+GM_addStyle/);
    } else {
      assert.match(result.code, /@grant\s+GM_addStyle/);
    }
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
  },
);

test('grant none warns for a custom injector but rejects missing resource grants', async ({
  project,
}) => {
  const userscript = { grant: 'none' } as const;
  await project.write({
    'main.js': "import './style.css';",
    'style.css': 'body { color: red; }',
  });
  const warnings: string[] = [];
  const script = await project.buildScript(
    { userscript, cssInject: 'css => GM_addStyle(css)' },
    captureWarnings(warnings),
  );
  assert.match(script.code, /@grant\s+none/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /userscript.grant.*GM_addStyle/);
  await assert.rejects(
    project.buildScript({
      userscript,
      externalResources: {
        './style.css': { url: 'https://example.test/style.css' },
      },
    }),
    /none conflicts with required APIs: GM_getResourceText/,
  );
});

test('explicit grants warn once for omitted script APIs without changing metadata', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './style.css'; import { GM_addStyle, GM_getValue } from '$';
      if (typeof GM_addStyle === 'function') GM_addStyle('body {}');
      globalThis.answer = GM_getValue('answer');`,
    'style.css': 'body { color: red; }',
  });
  const cases: [Userscript['grant'], string[]][] = [
    ['none', ['none']],
    [() => 'none', ['none']],
    [[], []],
    [['GM_getValue'], ['GM_getValue']],
    [() => ['GM_getValue'], ['GM_getValue']],
  ];
  for (const [grant, selected] of cases) {
    const warnings: string[] = [];
    const script = await project.buildScript(
      { userscript: { grant }, metaFile: true },
      captureWarnings(warnings),
    );
    assert.deepEqual(
      [...script.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]),
      selected,
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /userscript.grant.*GM_addStyle/);
    assert.equal(
      warnings[0].includes('GM_getValue'),
      !selected.includes('GM_getValue'),
    );
  }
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
  'redeclared GM aliases contribute to grant warnings and detection with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js':
        'var api = GM; var api; globalThis.value = api.getValue("key");',
    });
    const warnings: string[] = [];
    const config = captureWarnings(warnings);
    await project.buildScript(
      { userscript: { grant: 'none' } },
      { build: { ...config.build, minify } },
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /GM\.getValue/);
    const result = await project.buildScript({}, { build: { minify } });
    assert.match(result.code, /@grant\s+GM.getValue/);
  },
);

test.for([false, true])(
  'sandbox members and destructured GM methods retain grants with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import { GM, userWindow as sandbox } from '$';
        const { getValue, setValue: save } = GM;
        const { GM_deleteValue: remove, GM: api } = sandbox;
        globalThis.run = () => [
          sandbox.GM_getValue('k'), sandbox.GM.listValues(),
          getValue('k'), save('k', 1), remove('k'), api.deleteValue('k')
        ];`,
    });
    const script = await project.buildScript({}, { build: { minify } });
    assert.deepEqual(
      [...script.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]).sort(),
      [
        'GM.deleteValue',
        'GM.getValue',
        'GM.listValues',
        'GM.setValue',
        'GM_deleteValue',
        'GM_getValue',
      ],
    );
  },
);

test.for([false, true])(
  'dynamic userWindow access stays distinct from page window access with minify=%s',
  async (minify, { project }) => {
    const config = { build: { minify } };
    await project.write({
      'main.js': `import { userWindow as sandbox } from '$';
        globalThis.read = key => sandbox[key]('k');`,
    });
    await assert.rejects(
      project.buildScript({}, config),
      /Cannot detect permissions/,
    );
    const script = await project.buildScript(
      { userscript: { grant: ['GM_getValue'] } },
      config,
    );
    const context = vm.createContext({ window: { GM_getValue: () => 42 } });
    vm.runInContext(script.code, context);
    assert.equal(context.read('GM_getValue'), 42);
    assert.match(script.code, /@grant\s+GM_getValue/);

    await project.write({
      'main.js': `import { userWindow } from '$';
        globalThis.read = key => [window[key], userWindow.GM_info];`,
    });
    const page = await project.buildScript({}, config);
    assert.deepEqual(
      [...page.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]),
      ['GM_info'],
    );
  },
);

test.for([false, true])(
  'destructuring in a function sees a later sandbox alias with minify=%s',
  async (minify, { project }) => {
    await project.write({
      'main.js': `import { userWindow } from '$';
        import './style.css';
        const window = { value: 'local' };
        globalThis.sandbox = { userWindow };
        function read() {
          const { getValue } = api;
          return getValue(window.value);
        }
        const { GM: api } = userWindow;
        globalThis.read = read;`,
      'style.css': 'body { color: blue }',
    });
    const script = await project.buildScript({}, { build: { minify } });
    assert.match(script.code, /@grant\s+GM\.getValue/);
    const context = vm.createContext({
      window: { GM: { getValue: (key: string) => key } },
      GM_addStyle() {},
    });
    vm.runInContext(script.code, context);
    assert.equal(context.sandbox.userWindow, context.window);
    assert.equal(context.read(), 'local');
  },
);

test('only retained entry references and the active CSS injector contribute grants', async ({
  project,
}) => {
  await project.write({
    'main.js': `import { GM, GM_log } from '$';
      import './style.css';
      const dev = () => false;
      if (dev()) GM_log('debug');
      globalThis.supported = GM.xmlHttpRequest?.RESPONSE_TYPE_STREAM;`,
    'style.css': 'body { color: red }',
  });
  const script = await project.buildScript(
    { cssInject: 'css => GM_addElement("style", { textContent: css })' },
    { build: { minify: true } },
  );
  assert.deepEqual(
    [...script.code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]).sort(),
    ['GM.xmlHttpRequest', 'GM_addElement'],
  );
});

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
    'GM_getResourceText',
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
      () => 'none',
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
