import { expect, test } from '../../support/browser.ts';

test('an async cssInject method applies the built stylesheet in the browser', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': "import './style.css';",
    'style.css': 'body { color: rgb(12, 34, 56); }',
  });
  const script = await project.buildScript({
    async cssInject(css) {
      const style = document.createElement('style');
      style.id = 'custom-style';
      style.textContent = await Promise.resolve(css);
      document.head.append(style);
    },
  });
  await userscript.runBuilt(script, [script]);
  await expect(page.locator('head > style#custom-style')).toHaveCount(1);
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(12, 34, 56)');
  expect(diagnostics.errors).toEqual([]);
});
