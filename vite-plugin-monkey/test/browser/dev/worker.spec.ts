import { test, expect } from '../../support/browser.ts';

for (const base of ['/', '/dev/']) {
  test(`module Worker URL constructors run on a foreign page with base=${base}`, async ({
    project,
    page,
    userscript,
    diagnostics,
  }) => {
    await project.write({
      'main.js': `
        import Outer from './outer.js?worker';
        const direct = new Worker(new URL('./direct.ts?custom=1', import.meta.url), {
          type: 'module', name: 'direct', credentials: 'omit',
        });
        const nested = new Outer();
        const moduleURL = URL.createObjectURL(new Blob(['export default 43;'], { type: 'text/javascript' }));
        globalThis.result = Promise.all([direct, nested].map(worker => new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
          worker.onerror = event => { worker.terminate(); reject(new Error(event.message)); };
          worker.postMessage({ message: 'early message', moduleURL });
        }))).finally(() => URL.revokeObjectURL(moduleURL));
      `,
      'outer.js': `
        const worker = new Worker(new URL('./direct.ts', import.meta.url), {
          type: 'module', name: 'nested',
        });
        worker.onmessage = ({ data }) => { worker.terminate(); self.postMessage(data); };
        self.onmessage = ({ data }) => worker.postMessage(data);
      `,
      'direct.ts': `
        import { answer } from './dependency.ts';
        self.onmessage = async ({ data }: MessageEvent) => self.postMessage({
          answer, message: data.message, name: self.name,
          blobValue: (await import(/* @vite-ignore */ data.moduleURL)).default,
          viteEntry: new URL(import.meta.url).searchParams.get('worker_file') === '',
        });
      `,
      'dependency.ts': 'export const answer: number = 42;',
    });
    const { origin } = await project.serve({}, { base });
    const response = await fetch(`${origin}${base}__monkey-install.user.js`);
    expect(response.ok).toBe(true);
    await userscript.installDevelopment(await response.text());
    await page.waitForFunction(() => 'result' in globalThis);
    expect(await page.evaluate('result')).toEqual([
      {
        answer: 42,
        message: 'early message',
        name: 'direct',
        blobValue: 43,
        viteEntry: true,
      },
      {
        answer: 42,
        message: 'early message',
        name: 'nested',
        blobValue: 43,
        viteEntry: true,
      },
    ]);
    expect(diagnostics.errors).toEqual([]);
  });
}
