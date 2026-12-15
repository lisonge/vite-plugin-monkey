import { test, expect } from '../../support/browser.ts';

test('all newly audited exports survive bundling and minification without an iframe', async ({
  project,
  page,
  host,
  diagnostics,
}) => {
  void host;
  await project.copy('native-globals-audit');
  await project.linkDependencies(['core-js-pure']);
  const script = await project.buildScript(
    {
      nativeGlobals: {
        names: [
          'Error',
          'EvalError',
          'RangeError',
          'ReferenceError',
          'SyntaxError',
          'TypeError',
          'URIError',
          'RegExp',
          'JSON',
          'Reflect',
          'globalThis',
          'self',
          'Observable',
          'compositeKey',
          'compositeSymbol',
        ],
        source: 'polyfill',
      },
    },
    { build: { minify: true } },
  );
  await page.evaluate((code) => new Function(code)(), script.code);
  await expect(page.locator('body')).toHaveAttribute(
    'data-audit',
    '{"errors":true,"namespaces":true,"globals":true,"regexp":true,"observable":true,"composite":true}',
  );
  expect(await page.locator('iframe').count()).toBe(0);
  expect(diagnostics.errors).toEqual([]);
});

for (const mode of ['iframe', 'polyfill', 'mixed'] as const) {
  const source = mode === 'mixed' ? 'polyfill' : mode;
  for (const dynamic of [false, true]) {
    test(`${mode} protects ${dynamic ? 'split' : 'single'} production output on a polluted page`, async ({
      project,
      page,
      host,
      diagnostics,
    }) => {
      void host;
      await project.write({
        'main.js': dynamic
          ? `import('./lazy.js').then(({ read }) => { document.body.dataset.result = read(); });`
          : `import { read } from './lazy.js'; document.body.dataset.result = read();`,
        'lazy.js': `import { value } from 'fixture-dependency';
${
  mode === 'mixed'
    ? `
console.debug('mixed globals work');
fetch(${JSON.stringify(host + '/fetch')}).then(response => { document.body.dataset.fetch = String(response.status); });
const xhr = new XMLHttpRequest();
xhr.open('GET', ${JSON.stringify(host + '/xhr')});
xhr.onload = () => { document.body.dataset.xhr = String(xhr.status); };
xhr.send();
document.body.dataset.builtins = JSON.stringify([
  Array.isArray(new Array()), Object.keys({ a: 1 }).length,
  String(42), new Date(0).getTime(), new RegExp('a').test('a'),
  new Error('message').message, Math.max(1, 2), Reflect.get({ a: 1 }, 'a'),
  new DataView(new ArrayBuffer(8)).byteLength, parseInt('42'),
  Iterator.from([1, 2]).toArray().length,
]);`
    : ''
}
export const read = () => new Map([['value', new Set([value()]).values().next().value]]).get('value');`,
        'node_modules/fixture-dependency/package.json': JSON.stringify({
          name: 'fixture-dependency',
          main: 'index.cjs',
        }),
        'node_modules/fixture-dependency/index.cjs': `exports.value = () => new Map([['value', 'ok']]).get('value');`,
      });
      if (source === 'polyfill')
        await project.linkDependencies(['core-js-pure']);
      const script = await project.buildScript(
        {
          nativeGlobals: {
            names: [
              'Map',
              'Set',
              ...(mode === 'mixed'
                ? [
                    'console',
                    'XMLHttpRequest',
                    'fetch',
                    'Array',
                    'Object',
                    'String',
                    'Date',
                    'RegExp',
                    'Error',
                    'Math',
                    'JSON',
                    'Reflect',
                    'DataView',
                    'ArrayBuffer',
                    'parseInt',
                    'Iterator',
                  ]
                : []),
            ],
            source,
          },
        },
        { build: { minify: !dynamic } },
      );
      await page.evaluate(() => {
        window.Map = class LegacyMap {} as unknown as MapConstructor;
        window.Set = class LegacySet {} as unknown as SetConstructor;
      });
      await page.evaluate((code) => new Function(code)(), script.code);
      await expect(page.locator('body')).toHaveAttribute('data-result', 'ok');
      expect(await page.evaluate(() => window.Map.name)).toBe('LegacyMap');
      expect(await page.locator('iframe').count()).toBe(
        mode === 'polyfill' ? 0 : 1,
      );
      if (mode === 'mixed') {
        await expect(page.locator('body')).toHaveAttribute('data-fetch', '200');
        await expect(page.locator('body')).toHaveAttribute('data-xhr', '200');
        await expect(page.locator('body')).toHaveAttribute(
          'data-builtins',
          '[true,1,"42",0,true,"message",2,1,8,42,2]',
        );
        expect(
          diagnostics.logs.some((line) => line.includes('mixed globals work')),
        ).toBe(true);
      }
      expect(diagnostics.errors).toEqual([]);
    });
  }
}
