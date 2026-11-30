import { npmCdn } from '../../../src/node/index.ts';
import { test, expect } from '../../support/browser.ts';

for (const minify of [false, true, 'terser'] as const) {
  test(`npm resource URLs load ESM and WASM inside a Worker: minify=${minify}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    if (minify === 'terser') await project.linkDependencies(['terser']);
    await project.write({
      'node_modules/@fixture/core/package.json': JSON.stringify({
        name: '@fixture/core',
        version: '1.2.3',
        type: 'module',
        exports: { '.': './dist/core.js', './wasm': './dist/core.wasm' },
      }),
      'node_modules/@fixture/core/dist/core.js': '',
      'node_modules/@fixture/core/dist/core.wasm': '',
      'main.js': `import coreURL from '@fixture/core?url';
        import wasmURL from '@fixture/core/wasm?url';
        import W from './worker.js?worker';
        const worker = new W();
        globalThis.result = new Promise((resolve, reject) => {
          worker.onmessage = ({data}) => { worker.terminate(); resolve(data); };
          worker.onerror = event => { worker.terminate(); reject(new Error(event.message)); };
          worker.postMessage({ coreURL, wasmURL });
        });`,
      'worker.js': `self.onmessage = async ({ data }) => {
        const { default: init } = await import(/* @vite-ignore */ data.coreURL);
        self.postMessage(await init(data.wasmURL));
      };`,
    });
    const script = await project.buildScript(
      {
        externalResources: {
          '@fixture/core?url': { url: npmCdn.jsdelivr() },
          '@fixture/core/wasm?url': { url: npmCdn.jsdelivr() },
        },
      },
      { build: { minify } },
    );
    const manager = await userscript.runBuilt(script, [script], {
      resourceFormat: 'data',
      cachedResources: {
        'https://cdn.jsdelivr.net/npm/@fixture/core@1.2.3/dist/core.js': `export default async url => {
          const { instance } = await WebAssembly.instantiateStreaming(fetch(url));
          return instance.exports.answer();
        };`,
        'https://cdn.jsdelivr.net/npm/@fixture/core@1.2.3/dist/core.wasm':
          Buffer.from(
            'AGFzbQEAAAABBQFgAAF/AwIBAAcKAQZhbnN3ZXIAAAoGAQQAQSoL',
            'base64',
          ),
      },
    });
    expect(await page.evaluate('result')).toBe(42);
    expect(await manager.calls()).toEqual([
      'resource:@fixture/core?url',
      'resource:@fixture/core/wasm?url',
    ]);
    expect(diagnostics.errors).toEqual([]);
  });
}
