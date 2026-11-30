import monkey from '../../../src/node/index.ts';
import { test, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

const url = 'https://cdn.example.test/worker-module.js';

for (const lazyMain of [false, true])
  for (const minify of [false, true, 'terser'] as const) {
    test(`native and split Workers share the runtime: lazyMain=${lazyMain}, minify=${minify}`, async ({
      project,
      page,
      userscript,
      diagnostics,
    }) => {
      if (minify === 'terser') await project.linkDependencies(['terser']);
      const main = `import Direct from './direct.js?worker';
      import Split from './split.js?worker';
      const createWorker = 7;
      globalThis.result = Promise.all([Direct, Split].map(W => new Promise((resolve, reject) => {
        const worker = new W();
        worker.onmessage = ({data}) => { worker.terminate(); resolve([data, createWorker]); };
        worker.onerror = reject;
        worker.postMessage('early message');
      })));`;
      await project.write({
        'main.js': lazyMain
          ? `globalThis.load = () => import('./main-workers.js');`
          : main,
        'main-workers.js': main,
        'direct.js': `import { answer } from 'cached'; await Promise.resolve();
        self.onmessage = ({data}) => self.postMessage([answer, data]);`,
        'split.js': `self.onmessage = async ({data}) => self.postMessage([(await import('./lazy.js')).answer, data]);`,
        'lazy.js': 'export const answer = 43;',
      });
      const result = await project.build({
        build: { minify },
        plugins: [
          monkey({
            entry: 'main.js',
            assetPublicPath: 'https://example.test/assets/',
            externalImports: { cached: { url, resource: true } },
          }),
        ],
      });
      const script = userScript(result);
      if (!minify)
        expect(
          script.code.match(/function createModuleRegistry/g),
        ).toHaveLength(lazyMain ? 2 : 1);
      await userscript.runBuilt(script, buildOutput(result), {
        cachedResources: {
          [url]: 'export const answer = await Promise.resolve(42);',
        },
      });
      if (lazyMain) await page.evaluate('load()');
      expect(await page.evaluate('result')).toEqual([
        [[42, 'early message'], 7],
        [[43, 'early message'], 7],
      ]);
      expect(diagnostics.errors).toEqual([]);
    });
  }

test('native cached Worker initialization failures report errors and terminate the Worker', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker&inline';
      const worker = new W();
      globalThis.result = new Promise(resolve => {
        worker.onerror = event => { event.preventDefault(); resolve(event.message); };
      });
      worker.postMessage('early message');`,
    'worker.js': `import { answer } from 'cached'; self.onmessage = () => self.postMessage(answer);`,
  });
  const script = await project.buildScript({
    externalImports: { cached: { url, resource: true } },
  });
  expect(script.code).not.toContain('createModuleRegistry');
  await page.evaluate(() => {
    const NativeWorker = Worker;
    (globalThis as typeof globalThis & { terminated: boolean }).terminated =
      false;
    window.Worker = class extends NativeWorker {
      terminate() {
        (globalThis as typeof globalThis & { terminated: boolean }).terminated =
          true;
        super.terminate();
      }
    };
  });
  await userscript.runBuilt(script, [script], {
    cachedResources: {
      [url]: `export const answer = 42; throw new Error('direct entry failed');`,
    },
  });
  expect(await page.evaluate('result')).toContain('direct entry failed');
  await expect.poll(() => page.evaluate('terminated')).toBe(true);
  expect(diagnostics.errors).toEqual([]);
});
