import monkey from '../../../src/node/index.ts';
import { test, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

for (const resource of [false, true]) {
  for (const form of ['query', 'inline', 'constructor'] as const) {
    test(`native Worker preserves runtime imports, metadata and assets: ${form}, resource=${resource}`, async ({
      project,
      page,
      userscript,
      diagnostics,
    }) => {
      if (form === 'constructor') await project.linkDependencies(['terser']);
      await project.write({
        'main.js': `
          ${form === 'constructor' ? '' : `import W from './worker.js?worker${form === 'inline' ? '&inline' : ''}';`}
          const worker = ${form === 'constructor' ? "new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'native' })" : "new W({ name: 'native' })"};
          const core = URL.createObjectURL(new Blob(['export default 41;'], { type: 'text/javascript' }));
          const failure = URL.createObjectURL(new Blob(['throw new Error("core failed");'], { type: 'text/javascript' }));
          globalThis.result = new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
            worker.onerror = event => { worker.terminate(); reject(new Error(event.message)); };
            worker.postMessage({ core, failure });
          }).finally(() => { URL.revokeObjectURL(core); URL.revokeObjectURL(failure); });
        `,
        'worker.js': `
          import init from './answer.wasm?init';
          await Promise.resolve();
          export default function () { self.postMessage('default export must not be invoked'); }
          self.onmessage = async ({ data }) => {
            const first = await import(/* @vite-ignore */ data.core);
            const second = await import(/* @vite-ignore */ data.core);
            const json = await import(/* @vite-ignore */ 'data:application/json,42', { with: { type: 'json' } });
            let failure;
            try { await import(/* @vite-ignore */ data.failure); }
            catch (error) { failure = error.message; }
            let moduleWorker = false;
            try { importScripts(); } catch { moduleWorker = true; }
            self.postMessage({
              value: first.default, same: first === second, failure, json: json.default,
              wasm: (await init()).exports.answer(),
              moduleUrl: import.meta.url.startsWith('blob:'), moduleWorker, name: self.name,
            });
          };
        `,
        'answer.wasm': Buffer.from(
          'AGFzbQEAAAABBQFgAAF/AwIBAAcKAQZhbnN3ZXIAAAoGAQQAQSoL',
          'base64',
        ),
      });
      const result = await project.build({
        plugins: [
          monkey({
            entry: 'main.js',
            assetPublicPath: resource
              ? 'https://example.test/assets/'
              : undefined,
          }),
        ],
        build: {
          minify: form === 'constructor' ? 'terser' : form === 'inline',
        },
      });
      await userscript.runBuilt(userScript(result), buildOutput(result));
      expect(await page.evaluate('result')).toEqual({
        value: 41,
        same: true,
        failure: 'core failed',
        json: 42,
        wasm: 42,
        moduleUrl: true,
        moduleWorker: true,
        name: 'native',
      });
      expect(diagnostics.errors).toEqual([]);
    });
  }
}

test('runtime Worker URL overrides accept absolute URLs without inventing a module base', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `
      function create(url) { return new Worker(new URL(url, import.meta.url), { type: 'module' }); }
      const url = URL.createObjectURL(new Blob(['self.onmessage = () => self.postMessage(42);'], { type: 'text/javascript' }));
      let relativeRejected = false;
      try { create('./unknown-worker.js'); } catch (error) { relativeRejected = error instanceof TypeError; }
      const worker = create(url);
      globalThis.result = new Promise(resolve => {
        worker.onmessage = ({ data }) => { worker.terminate(); URL.revokeObjectURL(url); resolve({ data, relativeRejected }); };
        worker.postMessage(null);
      });
    `,
  });
  const script = await project.buildScript();
  await userscript.runBuilt(script, [script]);
  expect(await page.evaluate('result')).toEqual({
    data: 42,
    relativeRejected: true,
  });
  expect(diagnostics.errors).toEqual([]);
});

test('native Worker initialization failures close the resource bridge', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker'; const worker = new W();
      globalThis.result = new Promise(resolve => {
        worker.onerror = event => { event.preventDefault(); resolve(event.message); };
      }); worker.postMessage('early message');`,
    'worker.js': `await Promise.resolve(); throw new Error('native entry failed');`,
  });
  const result = await project.build({
    plugins: [
      monkey({
        entry: 'main.js',
        assetPublicPath: 'https://example.test/assets/',
      }),
    ],
  });
  await page.evaluate(() => {
    const NativeWorker = Worker;
    (globalThis as any).terminated = false;
    window.Worker = class extends NativeWorker {
      terminate() {
        (globalThis as any).terminated = true;
        super.terminate();
      }
    };
  });
  await userscript.runBuilt(userScript(result), buildOutput(result));
  expect(await page.evaluate('result')).toContain('native entry failed');
  await expect.poll(() => page.evaluate('terminated')).toBe(true);
  expect(diagnostics.errors).toEqual([]);
});
