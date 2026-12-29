import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { resolveConfig } from 'vite';
import { test } from '../support/fixture.ts';
import { nextBuild } from '../support/project.ts';
import monkey from '../../src/node/index.ts';

test('watch without disk output only resolves the build filenames', async ({
  project,
}) => {
  const files: string[] = [];
  await resolveConfig(
    {
      root: project.root,
      configFile: false,
      build: { watch: {}, write: false },
      plugins: [
        monkey({
          entry: 'main.js',
          scriptFile: 'test.user.js',
          metaFile(file) {
            files.push(file);
            return 'test.meta.js';
          },
          localFile: () => assert.fail('localFile requires disk output'),
        }),
      ],
    },
    'build',
  );
  assert.deepEqual(files, ['test.user.js']);
});

test('CSS ids stay unique alongside cached static imports on watch rebuilds', async ({
  project,
}) => {
  await project.write({
    'main.js': "import './base.css'; import './dynamic.js';",
    'base.css': '.base { color: red; }',
    'added.css': '.added { color: green; }',
    'dynamic.js': 'globalThis.ready = true;',
  });
  const watcher = await project.build({
    build: { watch: {}, write: true },
    plugins: [monkey({ entry: 'main.js', scriptFile: 'watch.user.js' })],
  });
  await nextBuild(watcher);
  const rebuilt = nextBuild(watcher);
  await project.write({
    'dynamic.js':
      "globalThis.load = () => Promise.all([import('./base.css'), import('./added.css')]);",
  });
  await rebuilt;
  const code = await fs.readFile(
    path.join(project.root, 'dist/watch.user.js'),
    'utf8',
  );
  const styles: string[] = [];
  const context = vm.createContext({
    GM_addStyle: (css: string) => styles.push(css),
  });
  vm.runInContext(code, context);
  await context.load();
  assert.equal(styles.length, 2);
  assert.match(styles[0], /\.base/);
  assert.match(styles[1], /\.added/);
});

test('each watch build resolves grants once before per-output transforms', async ({
  project,
}) => {
  await project.write({
    'main.js':
      "import { GM_getValue } from '$'; globalThis.answer = GM_getValue('key');",
  });
  let calls = 0;
  let metaFileCalls = 0;
  const localFileCalls: string[] = [];
  const downloadURL = 'https://example.test/test.user.js';
  const updateURL = 'https://example.test/test.meta.js';
  const watcher = await project.build({
    build: { watch: {}, write: true },
    plugins: [
      monkey({
        entry: 'main.js',
        scriptFile: 'test.user.js',
        metaFile(file) {
          metaFileCalls++;
          return file.replace('.user.js', '.meta.js');
        },
        localFile(file) {
          localFileCalls.push(file);
          return `install/${file}`;
        },
        userscript: {
          downloadURL,
          updateURL,
          grant(grants) {
            calls++;
            return [...grants, 'GM_notification'];
          },
        },
        transformMetadata({ target, entries }) {
          return [...entries, ['target', target]];
        },
      }),
    ],
  });
  const check = async (api: string) => {
    for (const [file, target] of [
      ['test.user.js', 'build'],
      ['test.meta.js', 'meta'],
      ['install/test.user.js', 'local'],
    ]) {
      const code = await fs.readFile(
        path.join(project.root, 'dist', file),
        'utf8',
      );
      assert.match(code, new RegExp('@target +' + target));
      assert.deepEqual(
        [...code.matchAll(/^\/\/ @(?:download|update)URL +(\S+)$/gm)].map(
          (m) => m[1],
        ),
        target === 'local' ? ['none', 'none'] : [downloadURL, updateURL],
      );
      assert.deepEqual(
        [...code.matchAll(/@grant\s+(\S+)/g)].map((m) => m[1]),
        [api, 'GM_notification'].sort(),
      );
    }
  };
  await nextBuild(watcher);
  assert.equal(calls, 1);
  await check('GM_getValue');
  const rebuilt = nextBuild(watcher);
  await project.write({
    'main.js': "import { GM_setValue } from '$'; GM_setValue('key', 42);",
  });
  await rebuilt;
  assert.equal(calls, 2);
  assert.equal(metaFileCalls, 1);
  assert.deepEqual(localFileCalls, ['test.user.js']);
  await check('GM_setValue');
});

test('localFile false skips only the watch installer and its metadata transform', async ({
  project,
}) => {
  await project.write({ 'main.js': 'globalThis.loaded = true;' });
  const targets: string[] = [];
  const watcher = await project.build({
    build: { watch: {}, write: true },
    plugins: [
      monkey({
        entry: 'main.js',
        scriptFile: 'test.user.js',
        metaFile: true,
        localFile: false,
        transformMetadata({ target, entries }) {
          targets.push(target);
          return entries;
        },
      }),
    ],
  });
  await nextBuild(watcher);
  assert.deepEqual(targets, ['build', 'meta']);
  assert.deepEqual((await fs.readdir(path.join(project.root, 'dist'))).sort(), [
    'test.meta.js',
    'test.user.js',
  ]);
});

test('watch preserves cached ESM resources and drops them when the importing chunk is removed', async ({
  project,
}) => {
  await project.write({
    'main.js': `import './consumer.js';`,
    'consumer.js': `globalThis.load = () => import('remote');`,
  });
  const watcher = await project.build({
    build: { watch: {}, write: true },
    plugins: [
      monkey({
        entry: 'main.js',
        scriptFile: 'test.user.js',
        externalImports: {
          remote: { url: 'https://example.test/remote.js', resource: true },
        },
      }),
    ],
  });
  const check = async (present: boolean) => {
    for (const filename of ['test.user.js', 'test.local.user.js']) {
      const code = await fs.readFile(
        path.join(project.root, 'dist', filename),
        'utf8',
      );
      assert.equal(/@resource\s+import:/.test(code), present);
      assert.equal(/@grant\s+GM_getResourceText/.test(code), present);
    }
  };
  await nextBuild(watcher);
  await check(true);
  for (const source of [
    `import './consumer.js'; console.log('cached');`,
    `console.log('removed');`,
    `import './consumer.js'; console.log('restored');`,
  ]) {
    const built = nextBuild(watcher);
    await fs.writeFile(path.join(project.root, 'main.js'), source);
    await built;
    await check(source.includes('import'));
  }
});

test(
  'watch retains cached dependency metadata and drops it when imports disappear',
  { timeout: 15000 },
  async ({ project }) => {
    const entry = path.join(project.root, 'main.js');
    await project.write({
      'main.js': `import './consumer.js';`,
      'consumer.js': `import text from 'remote-data'; import { value } from 'remote-library'; globalThis.result = [text, value];`,
    });
    const watcher = await project.build({
      build: { watch: {}, write: true },
      plugins: [
        monkey({
          entry: 'main.js',
          scriptFile: 'test.user.js',
          transformMetadata({ target, entries }) {
            if (target !== 'local') return entries;
            const last = entries.at(-1);
            assert.equal(last?.[0], 'require');
            assert.match(last![1], /^file:/);
            const resources = entries.filter(([key]) => key === 'resource');
            return [['count', String(resources.length)], ...entries];
          },
          externalGlobals: {
            'remote-library': {
              name: 'RemoteLibrary',
              url: ['https://example.test/library.js'],
            },
          },
          externalResources: {
            'remote-data': {
              url: 'https://example.test/data.txt',
              loader: 'raw',
            },
          },
        }),
      ],
    });
    const script = () =>
      fs.readFile(path.join(project.root, 'dist/test.user.js'), 'utf8');
    const installer = () =>
      fs.readFile(path.join(project.root, 'dist/test.local.user.js'), 'utf8');
    const localUrl = pathToFileURL(
      path.join(project.root, 'dist/test.user.js'),
    ).href;
    const checkDependencies = (code: string) => {
      assert.match(code, /@require\s+https:\/\/example.test\/library.js/);
      assert.match(
        code,
        /@resource\s+resource:remote-data\s+https:\/\/example.test\/data.txt/,
      );
      assert.match(code, /@grant\s+GM_getResourceText/);
    };
    await nextBuild(watcher);
    checkDependencies(await script());
    checkDependencies(await installer());
    assert.match(await installer(), /@count +1/);
    assert.doesNotMatch(await script(), /@count/);
    for (const source of [
      `import './consumer.js'; console.log('cached consumer');`,
      `console.log('no dependencies');`,
      `import './consumer.js'; console.log('restored consumer');`,
    ]) {
      const rebuilt = nextBuild(watcher);
      await fs.writeFile(entry, source);
      await rebuilt;
      const code = await script();
      const local = await installer();
      assert.match(
        local,
        source.includes('import') ? /@count +1/ : /@count +0/,
      );
      const requires = [...local.matchAll(/^\/\/ @require\s+(\S+)/gm)].map(
        ([, url]) => url,
      );
      assert.equal(requires.at(-1), localUrl);
      assert.equal(requires.filter((url) => url === localUrl).length, 1);
      if (source.includes('import')) {
        checkDependencies(code);
        checkDependencies(local);
        assert.equal(requires.length, 2);
      } else {
        assert.doesNotMatch(code, /@require|@resource|GM_getResourceText/);
        assert.doesNotMatch(local, /@resource|GM_getResourceText/);
        assert.deepEqual(requires, [localUrl]);
      }
    }
  },
);

test.for([false, true])(
  'watch installer loads the latest script from the actual output directory: override=%s',
  async (override, { project }) => {
    const script = 'nested/脚本 100% #.user.js';
    const localFile = override ? 'install/custom.user.js' : true;
    const outDir = 'watch output';
    const actualDir = override ? 'custom output' : outDir;
    const directory = path.join(project.root, actualDir);
    const entry = path.join(project.root, 'main.js');
    await project.write({
      'main.js': `import { GM_getValue } from '$'; globalThis.answer = GM_getValue('answer');`,
    });
    const watcher = await project.build({
      build: {
        watch: {},
        write: true,
        outDir,
        rolldownOptions: override ? { output: { dir: directory } } : {},
      },
      plugins: [
        monkey({
          entry: 'main.js',
          scriptFile: script,
          metaFile: true,
          localFile,
          userscript: {
            name: { '': 'Watch fixture', zh: '本地脚本' },
            match: 'https://example.test/*',
            require: 'https://example.test/first.js',
            $extra: { require: 'https://example.test/last.js' },
          },
        }),
      ],
    });
    await nextBuild(watcher);
    const installerPath = path.join(
      directory,
      localFile === true ? 'nested/脚本 100% #.local.user.js' : localFile,
    );
    const installer = await fs.readFile(installerPath, 'utf8');
    const requires = [...installer.matchAll(/^\/\/ @require\s+(\S+)/gm)].map(
      ([, url]) => url,
    );
    const localUrl = pathToFileURL(path.join(directory, script));
    assert.deepEqual(requires, [
      'https://example.test/first.js',
      'https://example.test/last.js',
      localUrl.href,
    ]);
    assert.match(installer, /@name:zh\s+本地脚本/);
    assert.match(installer, /^\/\/ @downloadURL +none$/m);
    assert.match(installer, /^\/\/ @updateURL +none$/m);
    assert.match(installer, /@match\s+https:\/\/example.test\/\*/);
    assert.match(installer, /@grant\s+GM_getValue/);
    assert.equal(installer.split('// ==/UserScript==')[1].trim(), '');
    const context = vm.createContext({ GM_getValue: () => 41 });
    vm.runInContext(await fs.readFile(localUrl, 'utf8'), context);
    assert.equal(context.answer, 41);

    const rebuilt = nextBuild(watcher);
    await fs.writeFile(
      entry,
      `import { GM_getValue, GM_setValue } from '$'; globalThis.answer = GM_getValue('answer') + 1; GM_setValue('answer', globalThis.answer);`,
    );
    await rebuilt;
    const updated = await fs.readFile(installerPath, 'utf8');
    assert.match(updated, /@grant\s+GM_setValue/);
    assert.equal([...updated.matchAll(/file:\/\/[^\s]+/g)].length, 1);
    context.GM_setValue = (_key: string, value: number) => {
      context.stored = value;
    };
    // Read the same URL captured at installation, after the watch rebuild.
    const code = await fs.readFile(localUrl, 'utf8');
    vm.runInContext(code, context);
    assert.equal(context.answer, 42);
    assert.equal(context.stored, 42);
    assert.doesNotMatch(code, /@require\s+file:/);
    assert.doesNotMatch(
      await fs.readFile(
        path.join(directory, 'nested/脚本 100% #.meta.js'),
        'utf8',
      ),
      /@require\s+file:/,
    );
  },
);
test(
  'watch rebuild drops removed resource declarations',
  { timeout: 15000 },
  async ({ project }) => {
    const { root } = project;
    await fs.writeFile(path.join(root, 'a.png'), 'image');
    const entry = path.join(root, 'main.js');
    await fs.writeFile(entry, `import a from './a.png'; console.log(a);`);
    const watcher = await project.build({
      build: { watch: {}, write: true },
      plugins: [
        monkey({
          entry: 'main.js',
          userscript: { name: 'Watch fixture' },
          scriptFile: 'test.user.js',
          assetPublicPath: 'https://example.com/',
        }),
      ],
    });

    await nextBuild(watcher);
    assert.match(
      await fs.readFile(path.join(root, 'dist/test.user.js'), 'utf8'),
      /@resource/,
    );
    const rebuilt = nextBuild(watcher);
    await fs.writeFile(entry, `console.log('no assets');`);
    await rebuilt;
    assert.match(
      await fs.readFile(path.join(root, 'dist/test.user.js'), 'utf8'),
      /@name\s+Watch fixture/,
    );
    assert.doesNotMatch(
      await fs.readFile(path.join(root, 'dist/test.user.js'), 'utf8'),
      /@resource|GM_getResourceURL/,
    );
  },
);
