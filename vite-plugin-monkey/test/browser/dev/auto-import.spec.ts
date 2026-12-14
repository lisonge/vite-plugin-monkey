import { test, expect } from '../../support/browser.ts';

test('GM auto-imports use the bridge in source and optimized dependencies without mounting on window', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'node_modules/gm-reader/package.json': JSON.stringify({
      name: 'gm-reader',
      main: 'index.cjs',
    }),
    'node_modules/gm-reader/index.cjs':
      "exports.read = () => GM === userWindow.GM && GM_getValue('answer');",
    'main.js': `
      import { read } from 'gm-reader';
      const values = [GM_getValue('answer'), read(), GM === userWindow.GM, typeof window.GM_getValue];
      document.body.dataset.values = values.join(',');
    `,
  });
  const { origin } = await project.serve(
    { autoImportGmApi: true },
    { optimizeDeps: { include: ['gm-reader'] } },
  );
  const installer = await (
    await fetch(origin + '/__monkey-install.user.js')
  ).text();
  await userscript.installDevelopment(installer, { gmValues: { answer: 42 } });
  await expect(page.locator('body')).toHaveAttribute(
    'data-values',
    '42,42,true,undefined',
  );
  expect(diagnostics.errors).toEqual([]);
});
