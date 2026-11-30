import { expect, test } from '../../support/browser.ts';

for (const iframe of [false, true]) {
  test(`development installation redirects ${iframe ? 'an iframe' : 'the page'} directly to the userscript with its origin`, async ({
    project,
    page,
    host,
    diagnostics,
  }) => {
    await project.write({ 'main.js': '' });
    const { origin } = await project.serve({}, { base: '/dev/' });
    const target = new URL('/dev/__vite-plugin-monkey.install.user.js', origin);
    target.searchParams.set('origin', origin);
    if (iframe) {
      await page.evaluate((origin) => {
        const frame = document.createElement('iframe');
        frame.src = origin + '/dev/';
        document.body.append(frame);
      }, origin);
      await expect(page.frameLocator('iframe').locator('body')).toContainText(
        '==UserScript==',
      );
      expect(page.frames().some((frame) => frame.url() === target.href)).toBe(
        true,
      );
      await expect(page).toHaveURL(host + '/');
    } else {
      await page.goto(origin + '/dev/', { waitUntil: 'commit' });
      await expect(page).toHaveURL(target.href);
      await expect(page.locator('body')).toContainText('==UserScript==');
    }
    expect(diagnostics.errors).toEqual([]);
  });
}
