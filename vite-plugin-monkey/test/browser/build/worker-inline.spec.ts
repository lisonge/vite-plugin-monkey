import monkey from '../../../src/node/index.ts';
import { expect, test } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

type ProbeWindow = Window &
  typeof globalThis & { __inlineResult: Promise<unknown> };

for (const tla of [false, true]) {
  test(`native inline Worker preserves embedded assets and module semantics: tla=${tla}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    if (tla) await project.linkDependencies(['terser']);
    const text = '中文 🐒 "double" \'single\' \\path\nline\u2028\u2029 $&';
    await project.write({
      'main.js': `
        import W from './worker.js?worker&inline';
        globalThis.__inlineResult = new Promise((resolve, reject) => {
          const worker = new W({ name: 'native-inline' });
          worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message)); };
          worker.onmessage = ({ data }) => {
            if (data === 'ready') worker.postMessage(null);
            else { worker.terminate(); resolve(data); }
          };
          ${tla ? '' : 'worker.postMessage(null);'}
        });
      `,
      'worker.js': `
        import init from './answer.wasm?init';
        import image from './image.svg';
        import { text } from './text.js';
        ${tla ? 'const instance = await init();' : ''}
        export const answer = 42;
        self.onmessage = async () => {
          ${tla ? '' : 'const instance = await init();'}
          const response = await fetch(image);
          self.postMessage({
            answer: instance.exports.answer(), text, name: self.name,
            image: await response.text(), mime: response.headers.get('content-type'),
            moduleUrl: import.meta.url.startsWith('blob:'),
            hooks: Object.getOwnPropertyNames(globalThis).filter((name) => /^__monkeyRegister|^__MONKEY_WORKER_ASSET_URL__/.test(name)),
          });
        };
        ${tla ? 'self.postMessage("ready");' : ''}
      `,
      'text.js': `export const text = ${JSON.stringify(text)};`,
      'image.svg':
        '<svg xmlns="http://www.w3.org/2000/svg"><text>inline</text></svg>',
      'answer.wasm': Buffer.from(
        'AGFzbQEAAAABBQFgAAF/AwIBAAcKAQZhbnN3ZXIAAAoGAQQAQSoL',
        'base64',
      ),
    });
    const result = await project.build({
      plugins: [monkey({ entry: 'main.js', userscript: { grant: 'none' } })],
      build: { minify: tla ? 'terser' : false },
    });
    const output = buildOutput(result);
    const script = userScript(result);
    expect(output).toHaveLength(1);
    expect(script.code).not.toMatch(/MessageChannel|GM_getResourceURL/);
    const manager = await userscript.runBuilt(script, output);
    expect(
      await page.evaluate(() => (window as ProbeWindow).__inlineResult),
    ).toEqual({
      answer: 42,
      text,
      name: 'native-inline',
      image:
        '<svg xmlns="http://www.w3.org/2000/svg"><text>inline</text></svg>',
      mime: 'image/svg+xml',
      moduleUrl: true,
      hooks: [],
    });
    expect(await manager.calls()).toEqual([]);
    expect(diagnostics.errors).toEqual([]);
  });
}

for (const inlineFirst of [false, true]) {
  test(`shared Worker entry keeps native inline and resource instances separate: inlineFirst=${inlineFirst}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    await project.write({
      'main.js': `
        ${
          inlineFirst
            ? "import Inline from './worker.js?worker&inline'; import Regular from './worker.js?worker';"
            : "import Regular from './worker.js?worker'; import Inline from './worker.js?worker&inline';"
        }
        function run(W, name) {
          return new Promise((resolve, reject) => {
            const worker = new W({ name });
            worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message)); };
            worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
            worker.postMessage(null);
          });
        }
        globalThis.__inlineResult = Promise.all([run(Inline, 'inline'), run(Regular, 'regular')]);
      `,
      'worker.js': `import { answer } from './answer.js'; self.onmessage = () => self.postMessage({ name: self.name, answer });`,
      'answer.js': 'export const answer = 42;',
    });
    const result = await project.build({
      plugins: [
        monkey({
          entry: 'main.js',
          assets: { publicPath: 'https://releases.invalid/inline/' },
        }),
      ],
    });
    const output = buildOutput(result);
    const script = userScript(result);
    const workerTypes = await page.evaluateHandle(() => {
      const types: (string | undefined)[] = [];
      const NativeWorker = Worker;
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          types.push(options?.type);
        }
      };
      return types;
    });
    try {
      const manager = await userscript.runBuilt(script, output);
      expect(
        await page.evaluate(() => (window as ProbeWindow).__inlineResult),
      ).toEqual([
        { name: 'inline', answer: 42 },
        { name: 'regular', answer: 42 },
      ]);
      expect(await workerTypes.jsonValue()).toEqual(['module', 'classic']);
      const files = output.filter((item) => item.type === 'asset');
      expect(files).toHaveLength(1);
      expect(await manager.calls()).toEqual([files[0].fileName]);
      expect(diagnostics.errors).toEqual([]);
    } finally {
      await workerTypes.dispose();
    }
  });
}
