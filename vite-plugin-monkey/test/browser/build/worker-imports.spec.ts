import monkey from '../../../src/node/index.ts';
import { withRemoteModules, expect } from '../../support/browser.ts';
import { buildOutput, userScript } from '../../support/project.ts';

const sources: Record<string, string> = {
  '/shared.js': `export let count = 0;
    export const increment = () => ++count;
    export function receiver() { return this; }
    await Promise.resolve();`,
  '/lazy.js': `globalThis.lazyEvaluations = (globalThis.lazyEvaluations ?? 0) + 1;
    export default 42;`,
  '/failure.js': `throw new Error('lazy dependency failed');`,
};

const test = withRemoteModules((path) => sources[path]);

for (const cached of [false, true])
  for (const resource of [false, true])
    for (const minify of [false, true, 'terser'] as const) {
      test(`native Worker external modules retain ESM semantics: cached=${cached}, resource=${resource}, minify=${minify}`, async ({
        project,
        page,
        userscript,
        diagnostics,
        remote,
      }) => {
        if (minify === 'terser') await project.linkDependencies(['terser']);
        const inline = minify === true;
        await project.write({
          'main.js': `import W from './worker.js?worker${inline ? '&inline' : ''}';
            const worker = ${minify === 'terser' ? "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })" : 'new W()'};
            const url = URL.createObjectURL(new Blob(['export default 7;'], { type: 'text/javascript' }));
            globalThis.call = action => new Promise((resolve, reject) => {
              worker.onmessage = ({ data }) => resolve(data);
              worker.onerror = event => reject(new Error(event.message));
              if (action) worker.postMessage({ action, url });
            });
            globalThis.result = call();
            globalThis.stop = () => { worker.terminate(); URL.revokeObjectURL(url); };`,
          'worker.js': `import { count, increment, receiver } from 'shared';
            import * as ns from 'shared';
            export { count } from 'shared';
            export * as shared from 'shared';
            const importResource = 'user binding';
            await new Promise(resolve => setTimeout(resolve, 30));
            // Native Workers can receive messages during top-level await.
            self.postMessage({ count, lazy: self.lazyEvaluations ?? 0 });
            self.onmessage = async ({ data }) => {
              increment();
              const same = ns === await import('shared');
              const [a, b] = await Promise.all([import('lazy'), import('lazy')]);
              let first, second;
              try { await import('failure'); } catch (error) { first = error; }
              try { await import('failure'); } catch (error) { second = error; }
              const runtime = await import(/* @vite-ignore */ data.url);
              const entry = await import(/* @vite-ignore */ import.meta.url);
              self.postMessage({ count, same, unbound: receiver() === undefined,
                lazySame: a === b, lazy: a.default, evaluations: self.lazyEvaluations,
                failure: first.message, sameError: first === second,
                runtime: runtime.default, moduleUrl: import.meta.url.startsWith('blob:'),
                reexport: entry.count, namespace: entry.shared === ns, importResource });
            };`,
        });
        const result = await project.build({
          build: { minify },
          worker: {
            plugins: () => [
              {
                name: 'retain-worker-exports',
                options(options) {
                  return { ...options, preserveEntrySignatures: 'strict' };
                },
              },
            ],
          },
          plugins: [
            monkey({
              entry: 'main.js',
              assetPublicPath: resource
                ? 'https://example.test/assets/'
                : undefined,
              externalImports: Object.fromEntries(
                ['shared', 'lazy', 'failure'].map((name) => [
                  name,
                  { url: remote.origin + '/' + name + '.js', resource: cached },
                ]),
              ),
            }),
          ],
        });
        const script = userScript(result);
        expect(script.code).not.toContain('createModuleRegistry');
        expect(script.code).not.toMatch(/MessageChannel|bootstrap/);
        const manager = await userscript.runBuilt(script, buildOutput(result), {
          cachedResources: Object.fromEntries(
            Object.entries(sources).map(([path, source]) => [
              remote.origin + path,
              source,
            ]),
          ),
        });
        expect(await page.evaluate('result')).toEqual({ count: 0, lazy: 0 });
        expect(
          (await manager.calls()).filter((name) => name.startsWith('import:')),
        ).toEqual(
          cached ? ['import:failure', 'import:lazy', 'import:shared'] : [],
        );
        expect(remote.requests).toEqual(cached ? [] : ['/shared.js']);
        const expected = {
          count: 1,
          same: true,
          unbound: true,
          lazySame: true,
          lazy: 42,
          evaluations: 1,
          failure: 'lazy dependency failed',
          sameError: true,
          runtime: 7,
          moduleUrl: true,
          reexport: 1,
          namespace: true,
          importResource: 'user binding',
        };
        expect(await page.evaluate("call('load')")).toEqual(expected);
        expect(await page.evaluate("call('load')")).toEqual({
          ...expected,
          count: 2,
          reexport: 2,
        });
        expect(
          (await manager.calls()).filter((name) => name.startsWith('import:')),
        ).toEqual(
          cached ? ['import:failure', 'import:lazy', 'import:shared'] : [],
        );
        expect(remote.requests).toEqual(
          cached ? [] : ['/shared.js', '/lazy.js', '/failure.js'],
        );
        await page.evaluate('stop()');
        expect(diagnostics.errors).toEqual([]);
      });
    }

test('cached static imports fail during native linking when a named export is missing', async ({
  project,
  page,
  userscript,
  diagnostics,
}) => {
  await project.write({
    'main.js': `import W from './worker.js?worker'; const worker = new W();
      globalThis.result = new Promise(resolve => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => { event.preventDefault(); resolve(event.type); };
      });`,
    'worker.js': `import { missing } from 'cached'; self.postMessage(missing);`,
  });
  const url = 'https://example.test/missing.js';
  const script = await project.buildScript({
    externalImports: { cached: { url, resource: true } },
  });
  await userscript.runBuilt(script, [script], {
    cachedResources: {
      [url]: `self.postMessage('must not evaluate'); export const answer = 42;`,
    },
  });
  // A native linking failure may dispatch a plain Event without a message.
  expect(await page.evaluate('result')).toBe('error');
  expect(diagnostics.errors).toEqual([]);
});
