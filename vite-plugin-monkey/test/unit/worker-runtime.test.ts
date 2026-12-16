import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from 'vitest';
import { quoteString } from '../../src/node/utils/code.ts';
import { createRuntimeHelpers } from '../../src/node/runtime/helpers.ts';
import { analyzeModule } from '../../src/node/modules/transform.ts';

const runtime =
  createRuntimeHelpers(
    analyzeModule(''),
    {},
    {
      worker: {
        entries: true,
        imports: true,
        assets: {
          mimeTypes: {
            wasm: 'application/wasm',
            svg: 'image/svg+xml',
          },
        },
      },
    },
  ).argument() + '.worker';

test.each([
  'data:application;base64,AP+A',
  'data:application/octet-stream,%00%FF%80',
])(
  'prepares and reuses dependency URLs before constructing native Workers (%s)',
  async (dataUrl) => {
    const blobs = new Map<string, Blob>();
    const entries: string[] = [];
    const reads: string[] = [];
    const createWorker = vm.runInNewContext(runtime, {
      Map: undefined,
      Blob,
      atob,
      URL: {
        createObjectURL(blob: Blob) {
          const url = 'blob:fixture/' + blobs.size;
          blobs.set(url, blob);
          return url;
        },
      },
      GM_getResourceText(name: string) {
        reads.push(name);
        return name === 'entry'
          ? 'import "import:shared"; import("import:shared"); import("import:lazy"); fetch("asset:file.WASM");'
          : 'export default ' + JSON.stringify(name);
      },
      GM_getResourceURL(name: string, blob: boolean) {
        reads.push(name);
        assert.equal(blob, false);
        return dataUrl;
      },
      Worker: class extends EventTarget {
        constructor(url: string, options: WorkerOptions) {
          super();
          assert.equal(options.type, 'module');
          entries.push(url);
        }
      },
    });
    const definition = {
      id: 0,
      code: { resource: 'entry' },
      dependencies: ['import:shared', 'asset:file.WASM', 'import:lazy'],
    };
    const first = createWorker(definition);
    const second = createWorker({ ...definition });
    assert.notEqual(first, second);
    assert.equal(entries[0], entries[1]);
    assert.equal(blobs.size, 4);
    const [shared, asset, lazy, entry] = blobs.keys();
    assert.equal(entries[0], entry);
    assert.equal(
      await blobs.get(entry)!.text(),
      `import "${shared}"; import("${shared}"); import("${lazy}"); fetch("${asset}");`,
    );
    createWorker({
      id: 1,
      code: `import "import:shared"; export * from 'import:shared'; const text = "import:other";`,
      dependencies: ['import:shared'],
    });
    assert.ok(!entries[2].includes('#'));
    assert.equal(
      await blobs.get(entries[2])!.text(),
      `import "${shared}"; export * from '${shared}'; const text = "import:other";`,
    );
    assert.deepEqual(reads, [
      'entry',
      'import:shared',
      'asset:file.WASM',
      'import:lazy',
    ]);
    assert.equal(blobs.get(shared)!.type, 'text/javascript');
    assert.equal(await blobs.get(lazy)!.text(), 'export default "import:lazy"');
    const file = blobs.get(asset)!;
    assert.equal(file.type, 'application/wasm');
    assert.deepEqual(
      [...new Uint8Array(await file.arrayBuffer())],
      [0, 255, 128],
    );
  },
);

test('unknown and extensionless Worker assets use the binary MIME fallback', () => {
  const types: string[] = [];
  const createWorker = vm.runInNewContext(runtime, {
    Blob,
    atob,
    URL: {
      createObjectURL(blob: Blob) {
        types.push(blob.type);
        return 'blob:fixture/' + types.length;
      },
    },
    GM_getResourceURL: () => 'data:text/plain;base64,QQ==',
    Worker: class {},
  });
  createWorker({
    id: 0,
    code: 'fetch("asset:file.unknown"); fetch("asset:no-extension");',
    dependencies: ['asset:file.unknown', 'asset:no-extension'],
  });
  assert.deepEqual(types, [
    'application/octet-stream',
    'application/octet-stream',
    'text/javascript',
  ]);
});

test('Worker preserves manager Blob URLs and both JS quote styles', async () => {
  const managed = 'blob:https://example.test/managed$&\'"';
  const name = 'asset:it\'s-"quoted"\\image.svg';
  const reads: string[] = [];
  const entries: Blob[] = [];
  const createWorker = vm.runInNewContext(runtime, {
    Blob,
    URL: {
      createObjectURL(blob: Blob) {
        entries.push(blob);
        return 'blob:entry';
      },
    },
    GM_getResourceURL(name: string, isBlobUrl: boolean) {
      assert.equal(isBlobUrl, false);
      reads.push(name);
      return managed;
    },
    Worker: class {
      constructor(url: string) {
        assert.equal(url, 'blob:entry');
      }
    },
  });
  const definition = {
    id: 0,
    code:
      '[' +
      quoteString(name, '"') +
      ', ' +
      quoteString(name, "'") +
      ' + "#icon"]',
    dependencies: [name],
  };
  createWorker(definition);
  createWorker(definition);
  assert.deepEqual(reads, [name]);
  assert.equal(entries.length, 1);
  const code = await entries[0].text();
  assert.match(code, /^\["blob:.*?, 'blob:/);
  assert.deepEqual([...vm.runInNewContext(code)], [managed, managed + '#icon']);
  assert.doesNotMatch(
    runtime,
    /XMLHttpRequest|\bfetch\(|revokeObjectURL|MessageChannel/,
  );
});

test('resource failures throw before the Worker constructor runs', () => {
  const createWorker = vm.runInNewContext(runtime, {
    URL,
    Blob,
    GM_getResourceText: () => undefined,
    GM_getResourceURL: () => 'https://example.test/unavailable',
  });
  assert.throws(
    () => createWorker({ id: 0, code: { resource: 'entry' } }),
    /Missing Worker resource: entry/,
  );
  assert.throws(
    () => createWorker({ id: 0, code: '', dependencies: ['import:lazy'] }),
    /Missing Worker resource: import:lazy/,
  );
  assert.throws(
    () =>
      createWorker({
        id: 0,
        code: '',
        dependencies: ['asset:file'],
      }),
    /Missing local Worker resource: asset:file/,
  );
});

test('a rejected Worker constructor leaves the cached entry available for retry', () => {
  let created = 0;
  const createWorker = vm.runInNewContext(runtime, {
    Blob,
    URL: {
      createObjectURL: () => 'blob:entry' + ++created,
    },
    Worker: class {
      constructor(url: string, options: WorkerOptions) {
        if (!options.name) throw new Error('blocked');
        assert.equal(url, 'blob:entry1');
      }
    },
  });
  assert.throws(() => createWorker({ id: 0, code: '' }), /blocked/);
  createWorker({ id: 0, code: '' }, { name: 'retry' });
  assert.equal(created, 1);
});
