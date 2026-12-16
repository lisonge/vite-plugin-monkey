import { expect, test } from '../../support/browser.ts';
import {
  buildWorkerFixture,
  publicPath,
  runWorkerFixture,
  type WorkerImport,
} from '../../support/worker-resource.ts';

const settle = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error: String(error) }),
  );

const cases = (['inline', 'resource'] as const).flatMap((mode) =>
  (
    [
      'query',
      'inline-query',
      'dynamic-query',
      'constructor',
    ] satisfies WorkerImport[]
  ).map((form) => ({ mode, form })),
);
for (const { mode, form } of cases) {
  test.describe(`${mode} / ${form}`, () => {
    test('preserves production environment, modules, assets and isolation', async ({
      project,
      page,
      diagnostics,
      userscript,
      disposables,
    }) => {
      if (form === 'inline-query') await project.linkDependencies(['terser']);
      const { output, script } = await buildWorkerFixture(project, mode, form, {
        build: {
          minify: form === 'inline-query' ? 'terser' : form === 'constructor',
        },
        ...(mode === 'resource' && form === 'constructor'
          ? {
              worker: {
                rolldownOptions: {
                  output: {
                    entryFileNames: 'workers/[name]-[hash].js',
                    chunkFileNames: 'chunks/[name]-[hash].js',
                    assetFileNames: 'media/[name]-[hash][extname]',
                  },
                },
              },
            }
          : {}),
      });
      expect(script.code).not.toMatch(/MessageChannel|function bootstrap\(/);
      const harness = await runWorkerFixture(
        { page, diagnostics, userscript, disposables },
        script,
        output,
        form === 'constructor' ? 'data' : 'blob',
      );
      const productionEnvironment = {
        dev: false,
        prod: true,
        node: 'production',
      };
      expect(await harness.call(0, 'names')).toEqual(
        Array(27).fill('undefined'),
      );
      expect(await harness.environment()).toEqual(productionEnvironment);
      expect(await harness.call(0, 'environment')).toEqual(
        productionEnvironment,
      );
      expect(await harness.call(1, 'environment')).toEqual(
        productionEnvironment,
      );
      expect(await harness.initial()).toMatchObject({ count: 0, events: [] });
      expect(await harness.transfer()).toEqual({
        detached: true,
        bytes: [3, 5, 8],
      });
      expect(await harness.call(0, 'context')).toEqual({
        name: 'first-worker',
        gm: 'undefined',
      });
      expect(await harness.call(1, 'context')).toEqual({
        name: 'second-worker',
        gm: 'undefined',
      });
      expect(await harness.call(0, 'sourceText')).toBe(
        '中文 🐒 "double" \'single\' \\path\nline\r\n\ttab\u2028\u2029',
      );
      expect(await harness.call(0, 'runtimeGlobals')).toEqual([]);
      const lazyResource = output.find(
        (item) =>
          item.type === 'asset' &&
          item.fileName.endsWith('.js') &&
          String(item.source).includes('lazy:execute'),
      );
      if (mode === 'resource' && form !== 'inline-query') {
        expect(lazyResource).toBeDefined();
        expect(await harness.calls()).toContain(
          'asset:' + lazyResource!.fileName,
        );
      }
      expect(await harness.call(0, 'lazy')).toMatchObject({
        sameNamespace: true,
        sameAsPrevious: true,
        value: 11,
        events: ['lazy:execute'],
      });
      if (mode === 'resource' && form !== 'inline-query') {
        expect(
          (await harness.calls()).filter(
            (name) => name === 'asset:' + lazyResource!.fileName,
          ),
        ).toHaveLength(1);
      }
      expect(await harness.call(0, 'lazy')).toMatchObject({
        sameNamespace: true,
        sameAsPrevious: true,
        value: 12,
        events: ['lazy:execute'],
      });
      await harness.call(0, 'mutate', 4);
      expect(await harness.call(0, 'bindings')).toEqual({
        direct: 5,
        reexported: 5,
        namespace: 5,
      });
      expect(await harness.call(0, 'mutateCycle')).toMatchObject({
        cycle: { a: 'A1', b: 'B1', fromA: 'B1', fromB: 'A1' },
      });
      expect(await harness.call(1, 'snapshot')).toMatchObject({
        count: 0,
        events: [],
        cycle: { a: 'A0', b: 'B0', fromA: 'B0', fromB: 'A0' },
      });
      const firstTla = settle(harness.call(0, 'loadTla'));
      const secondTla = settle(harness.call(1, 'loadTla'));
      await Promise.all([
        harness.event(0, 'tla:waiting'),
        harness.event(1, 'tla:waiting'),
      ]);
      await harness.call(0, 'releaseTla');
      expect(await firstTla).toEqual({ value: 42 });
      expect(await harness.call(1, 'snapshot')).toMatchObject({
        events: ['tla:waiting'],
      });
      await harness.call(1, 'releaseTla');
      expect(await secondTla).toEqual({ value: 42 });
      expect(await harness.call(1, 'snapshot')).toMatchObject({
        events: ['tla:waiting', 'tla:complete', 'tla:importer', 'tla:resolved'],
      });
      await expect(harness.call(0, 'rejectTla')).rejects.toThrow(
        'TLA rejected',
      );
      expect(await harness.call(0, 'resources')).toEqual({
        image: expect.stringMatching(
          /^<svg xmlns=['"]http:\/\/www\.w3\.org\/2000\/svg['"]><symbol id=['"]symbol['"]\/><\/svg>\s*$/,
        ),
        mime: 'image/svg+xml',
        sameImage: true,
        fragment: '#symbol',
        bytes: [0, 1, 127, 128, 254, 255],
        initialized: 42,
        streamed: 42,
      });
      expect(await harness.call(1, 'resources')).toMatchObject({
        initialized: 42,
        streamed: 42,
      });
      expect(await harness.unexpected()).toEqual([]);
      expect(harness.errors).toEqual([]);
      expect(
        harness.requests.filter((url) => url.startsWith(publicPath)),
      ).toEqual([]);
      if (mode === 'resource') {
        if (form === 'constructor') {
          for (const directory of ['workers/', 'media/']) {
            expect(
              output.some((item) => item.fileName.startsWith(directory)),
            ).toBe(true);
          }
        }
        const resources = [
          ...script.code.matchAll(/@resource\s+(\S+)\s+(\S+)/g),
        ];
        expect(
          resources.filter(([, name]) => name.endsWith('.js')),
        ).toHaveLength(form === 'inline-query' ? 0 : 1);
        expect(resources.some(([, name]) => name.endsWith('.js'))).toBe(
          form !== 'inline-query',
        );
        for (const [, name, url] of resources) {
          expect(output.some((item) => 'asset:' + item.fileName === name)).toBe(
            true,
          );
          expect(url).toBe(publicPath + name.slice('asset:'.length));
        }
        const calls = await harness.calls();
        expect(calls.length).toBeGreaterThanOrEqual(3);
        expect(
          calls.every((name) => resources.some((entry) => entry[1] === name)),
        ).toBe(true);
        expect(script.code).toMatch(/@grant\s+GM_getResourceURL/);
        const meta = output.find((item) => item.fileName.endsWith('.meta.js'));
        expect(meta?.type).toBe('asset');
        if (meta?.type === 'asset')
          expect(String(meta.source).match(/@resource[^\n]*/g)).toEqual(
            script.code.match(/@resource[^\n]*/g),
          );
      } else {
        expect(await harness.calls()).toEqual([]);
        expect(script.code).not.toMatch(
          /@resource\s|@grant\s+GM_getResource|MessageChannel/,
        );
      }
    });
  });
}

test('missing GM resources fail synchronously before Worker construction', async ({
  project,
  page,
  diagnostics,
  userscript,
  disposables,
}) => {
  const { output, script } = await buildWorkerFixture(project, 'resource');
  await expect(
    runWorkerFixture(
      { page, diagnostics, userscript, disposables },
      script,
      output,
      'data',
      true,
    ),
  ).rejects.toThrow(/Missing fixture resource/);
  expect(
    diagnostics.requests.filter((url) => url.startsWith(publicPath)),
  ).toEqual([]);
});

test('application errors preserve native imports and asset URLs', async ({
  project,
  page,
  diagnostics,
  userscript,
  disposables,
}) => {
  const { output, script } = await buildWorkerFixture(project, 'resource');
  const harness = await runWorkerFixture(
    { page, diagnostics, userscript, disposables },
    script,
    output,
  );
  expect(await harness.initial()).toMatchObject({ events: [] });
  expect(await harness.call(0, 'snapshot')).toMatchObject({ events: [] });
  expect(await harness.applicationError(0)).toContain(
    'Intentional Worker application error',
  );
  expect(await harness.call(0, 'lazy')).toMatchObject({
    sameNamespace: true,
    value: 11,
    events: ['lazy:execute'],
  });
  expect(await harness.call(0, 'resources')).toMatchObject({
    initialized: 42,
    streamed: 42,
  });
  expect(harness.errors).toEqual([]);
  expect(await harness.unexpected()).toEqual([]);
});
