import monkey from '../../../src/node/index.ts';
import { expect, test } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

type ProbeWindow = Window &
  typeof globalThis & { __inlineResult: Promise<unknown> };

for (const dynamic of [false, true])
  for (const inlineFirst of [false, true]) {
    test(`shared cached Worker entry supports inline and resource loading: dynamic=${dynamic}, inlineFirst=${inlineFirst}`, async ({
      project,
      page,
      userscript,
      diagnostics,
    }) => {
      const url = 'https://cdn.example.test/shared.js';
      await project.write({
        'main.js': `
          ${
            inlineFirst
              ? "import Inline from './worker.js?worker&inline'; import Regular from './worker.js?worker';"
              : "import Regular from './worker.js?worker'; import Inline from './worker.js?worker&inline';"
          }
          function run(W) {
            return new Promise((resolve, reject) => {
              const worker = new W();
              worker.onerror = event => { worker.terminate(); reject(new Error(event.message)); };
              worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
              worker.postMessage('early');
            });
          }
          globalThis.__inlineResult = Promise.all([run(Inline), run(Regular)]);
        `,
        'worker.js': `
          import * as shared from 'cached';
          self.onmessage = async ({ data }) => {
            const same = shared === await import('cached');
            const answer = ${dynamic ? "(await import('./lazy.js')).answer" : '42'};
            self.postMessage({ same, count: shared.increment(), answer, data });
          };
        `,
        'lazy.js': 'export const answer = 42;',
      });
      const result = await project.build({
        build: { minify: inlineFirst },
        plugins: [
          monkey({
            entry: 'main.js',
            assetPublicPath: 'https://releases.invalid/shared/',
            externalImports: { cached: { url, resource: true } },
          }),
        ],
      });
      const script = userScript(result);
      const output = buildOutput(result);
      if (!inlineFirst) {
        expect(script.code).toMatch(
          /\bid:\s*\d+,\s*code:\s*\{\s*resource:\s*"asset:/,
        );
        expect(script.code).not.toMatch(
          /"(?:id|code|resource|dependencies)"\s*:/,
        );
      }
      expect(output.filter((item) => item.type === 'asset')).toHaveLength(1);
      await userscript.runBuilt(script, output, {
        cachedResources: {
          [url]: 'let count = 0; export const increment = () => ++count;',
        },
      });
      expect(
        await page.evaluate(() => (window as ProbeWindow).__inlineResult),
      ).toEqual([
        { same: true, count: 1, answer: 42, data: 'early' },
        { same: true, count: 1, answer: 42, data: 'early' },
      ]);
      expect(diagnostics.errors).toEqual([]);
    });
  }

for (const external of [false, true]) {
  test(`distinct Workers share a MIME lookup by extension and cache only requested assets: external=${external}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    const shared = '<svg>shared</svg>';
    const icon = '<svg>icon</svg>';
    const conflicts = Array.from(
      { length: 10 },
      (_, i) => 'asset:shared.svg:' + i,
    );
    await project.write({
      'main.js': `import A from './a.js?worker&inline';
        import B from './b.js?worker&inline';
        function run(W) {
          return new Promise((resolve, reject) => {
            const worker = new W();
            worker.onerror = reject;
            worker.onmessage = ({data}) => {worker.terminate(); resolve(data)};
          });
        }
        globalThis.first = run(A);
        globalThis.next = () => run(B);`,
      'a.js': `import shared from '/shared.svg?url';
        self.postMessage([shared, 'asset:shared.svg', ${JSON.stringify(conflicts)}]);`,
      'b.js': `import shared from '/shared.svg?url';
        import icon from '/icon.SVG?url';
        self.postMessage([shared, icon]);`,
      'public/shared.svg': shared,
      'public/icon.SVG': icon,
    });
    const result = await project.build({
      build: { minify: false },
      plugins: [
        monkey({
          entry: 'main.js',
          assetPublicPath: external
            ? 'https://example.test/assets/'
            : undefined,
        }),
      ],
    });
    const script = userScript(result);
    expect(script.code.match(/image\/svg\+xml/g)).toHaveLength(1);
    expect(script.code).toMatch(/\bsvg:\s*"image\/svg\+xml"/);
    if (!external) expect(script.code).toMatch(/"asset:shared\.svg:10":\s*"/);
    const lists = [
      ...script.code.matchAll(/\bdependencies:\s*(\[[^\]]+\])/g),
    ].map(([, list]) => JSON.parse(list));
    expect(lists).toContainEqual(['asset:shared.svg:10']);
    expect(lists).toContainEqual(['asset:icon.SVG', 'asset:shared.svg:10']);
    for (const svg of [shared, icon]) {
      expect(
        script.code.split(Buffer.from(svg).toString('base64')).length - 1,
      ).toBe(external ? 0 : 1);
    }
    const manager = await userscript.runBuilt(script, buildOutput(result));
    const [first, literal, untouched] =
      await page.evaluate<[string, string, string[]]>('first');
    expect(untouched).toEqual(conflicts);
    expect(literal).toBe('asset:shared.svg');
    expect(await manager.calls()).toEqual(
      external ? ['asset:shared.svg:10'] : [],
    );
    const [second, other] = await page.evaluate<string[]>('next()');
    expect(second).toBe(first);
    expect(await manager.calls()).toEqual(
      external ? ['asset:shared.svg:10', 'asset:icon.SVG'] : [],
    );
    const contents = await page.evaluate(
      (urls) =>
        Promise.all(
          urls.map(async (url) => {
            const response = await fetch(url);
            return [
              response.headers.get('content-type'),
              await response.text(),
            ];
          }),
        ),
      [second, other],
    );
    expect(contents).toEqual([
      ['image/svg+xml', shared],
      ['image/svg+xml', icon],
    ]);
    expect(diagnostics.errors).toEqual([]);
  });
}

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
            hooks: Object.getOwnPropertyNames(globalThis).filter((name) => /^register|^assetUrl/.test(name)),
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
          assetPublicPath: 'https://releases.invalid/inline/',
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
      expect(await workerTypes.jsonValue()).toEqual(['module', 'module']);
      const files = output.filter((item) => item.type === 'asset');
      expect(files).toHaveLength(1);
      expect(await manager.calls()).toEqual(['asset:' + files[0].fileName]);
      expect(diagnostics.errors).toEqual([]);
    } finally {
      await workerTypes.dispose();
    }
  });
}
