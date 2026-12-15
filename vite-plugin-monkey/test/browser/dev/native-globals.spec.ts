import { test, expect } from '../../support/browser.ts';

test('all newly audited exports work through dependency optimization without an iframe', async ({
  project,
  page,
  host,
  diagnostics,
}) => {
  void host;
  await project.copy('native-globals-audit');
  await project.linkDependencies(['core-js-pure']);
  const { origin, server } = await project.serve({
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
  });
  expect(
    server.config.optimizeDeps.include?.filter(
      (name) => name === 'core-js-pure/actual/error',
    ),
  ).toHaveLength(1);
  const installer = await (
    await fetch(origin + '/__monkey-install.user.js')
  ).text();
  await page.evaluate(
    (code) => new Function('window', code)({ GM: {} }),
    installer,
  );
  await expect(page.locator('body')).toHaveAttribute(
    'data-audit',
    '{"errors":true,"namespaces":true,"globals":true,"regexp":true,"observable":true,"composite":true}',
  );
  expect(await page.locator('iframe').count()).toBe(0);
  expect(diagnostics.errors).toEqual([]);
});

for (const source of ['iframe', 'polyfill'] as const) {
  test(`${source} protects the Vite client, optimized dependencies and CSS HMR`, async ({
    project,
    page,
    host,
    diagnostics,
  }) => {
    void host;
    await project.write({
      'main.js': `import { read } from 'fixture-dependency';
import './style.css';
document.body.innerHTML = '<h1 id="native-fixture">' + new Map([['value', read()]]).get('value') + '</h1>';
if (import.meta.hot) import.meta.hot.accept();`,
      'style.css': '#native-fixture { color: rgb(255, 0, 0); }',
      'node_modules/fixture-dependency/package.json': JSON.stringify({
        name: 'fixture-dependency',
        main: 'index.cjs',
      }),
      'node_modules/fixture-dependency/index.cjs': `exports.read = () => new Map([['value', 'native globals work']]).get('value');`,
    });
    if (source === 'polyfill') await project.linkDependencies(['core-js-pure']);
    const { origin } = await project.serve(
      { nativeGlobals: { names: ['Map', 'Set', 'Object'], source } },
      {
        base: '/dev/',
        optimizeDeps: { include: ['fixture-dependency'] },
        server: { hmr: true, watch: {} },
      },
    );
    await page.evaluate(() => {
      window.Map = class LegacyMap {} as unknown as MapConstructor;
      window.Set = class LegacySet {} as unknown as SetConstructor;
    });
    const installer = await (
      await fetch(origin + '/dev/__monkey-install.user.js')
    ).text();
    // Run only on the host: a real manager does not match this HTTP URL against about:blank frames.
    await page.evaluate(
      (code) => new Function('window', code)({ GM: {} }),
      installer,
    );
    await expect(page.locator('h1')).toHaveText('native globals work');
    await expect(page.locator('h1')).toHaveCSS('color', 'rgb(255, 0, 0)');
    await project.write({
      'style.css': '#native-fixture { color: rgb(0, 0, 255); }',
    });
    await expect(page.locator('h1')).toHaveCSS('color', 'rgb(0, 0, 255)');
    expect(await page.evaluate(() => window.Map.name)).toBe('LegacyMap');
    expect(await page.evaluate(() => window.Set.name)).toBe('LegacySet');
    expect(await page.locator('iframe').count()).toBe(1);
    expect(diagnostics.errors).toEqual([]);
  });
}

for (const source of ['iframe', 'polyfill'] as const) {
  test(`${source} provides console, XHR and bound Window methods`, async ({
    project,
    page,
    host,
    diagnostics,
  }) => {
    await project.write({
      'main.js': `console.debug('native console works');
document.body.dataset.value = String(new Map([['value', parseInt('42')]]).get('value'));
fetch(${JSON.stringify(host + '/fetch')}).then(response => { document.body.dataset.fetch = String(response.status); });
document.body.dataset.style = getComputedStyle(document.body).display;
const xhr = new XMLHttpRequest();
xhr.open('GET', ${JSON.stringify(host + '/xhr')});
xhr.onload = () => { document.body.dataset.xhr = String(xhr.status); };
xhr.send();`,
    });
    if (source === 'polyfill') await project.linkDependencies(['core-js-pure']);
    const { origin } = await project.serve({
      nativeGlobals: {
        names: [
          'Map',
          'console',
          'XMLHttpRequest',
          'fetch',
          'getComputedStyle',
          'parseInt',
        ],
        source,
      },
    });
    await page.evaluate(() => {
      window.console = {} as Console;
      window.XMLHttpRequest =
        class LegacyXHR {} as unknown as typeof XMLHttpRequest;
      window.fetch = () => {
        throw new Error('host fetch was used');
      };
    });
    const installer = await (
      await fetch(origin + '/__monkey-install.user.js')
    ).text();
    await page.evaluate(
      (code) => new Function('window', code)({ GM: {} }),
      installer,
    );
    await expect(page.locator('body')).toHaveAttribute('data-xhr', '200');
    await expect(page.locator('body')).toHaveAttribute('data-fetch', '200');
    await expect(page.locator('body')).toHaveAttribute('data-value', '42');
    await expect(page.locator('body')).toHaveAttribute('data-style', 'block');
    expect(await page.locator('iframe').count()).toBe(1);
    expect(
      diagnostics.logs.some((line) => line.includes('native console works')),
    ).toBe(true);
    expect(diagnostics.errors).toEqual([]);
  });
}
