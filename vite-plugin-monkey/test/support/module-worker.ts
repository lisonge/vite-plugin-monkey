import type { BrowserFixtures } from './browser.ts';
import { createWorkerRequests } from '../fixtures/shared/worker-requests.ts';

export type WorkerTransport = 'worker' | 'worker&inline';

export async function createWorkerLab(
  {
    project,
    page,
    diagnostics,
    disposables,
    userscript,
  }: Pick<
    BrowserFixtures,
    'project' | 'page' | 'diagnostics' | 'disposables' | 'userscript'
  >,
  mode: WorkerTransport,
) {
  await project.copy('module-worker');
  await project.write({
    'main.js': `import W from './worker.js?${mode}'; globalThis.makeWorker = () => new W();`,
    'worker.js': `import * as entry from './entry.js';
      self.addEventListener('message', async ({data}) => {
        const {id, method, args} = data;
        try {
          self.postMessage({id, value: await entry[method](...args)});
        } catch (error) { self.postMessage({id,error:String(error.stack || error)}); }
      });`,
  });
  const script = await project.buildScript();
  await userscript.runBuilt(script, [script]);
  const lab = await page.evaluateHandle((requestsSource) => {
    const createRequests = new Function(
      'return (' + requestsSource + ')',
    )() as typeof createWorkerRequests;
    function createProbe() {
      const worker = (
        globalThis as typeof globalThis & { makeWorker(): Worker }
      ).makeWorker();
      const requests = createRequests();
      worker.addEventListener('error', (event) =>
        requests.fail(new Error(event.message)),
      );
      worker.addEventListener('messageerror', () =>
        requests.fail(new Error('Invalid Worker message')),
      );
      worker.addEventListener('message', ({ data }) => {
        if (data.fatal) return requests.fail(new Error(data.fatal));
        requests.receive(data);
      });
      return {
        call(method: string, args: unknown[]) {
          const { id, response } = requests.request();
          worker.postMessage({ id, method, args });
          return response;
        },
        event: requests.event,
        close() {
          worker.terminate();
          requests.fail(new Error('Worker terminated'));
        },
      };
    }
    const workers: ReturnType<typeof createProbe>[] = [];
    return {
      create() {
        workers.push(createProbe());
        return workers.length - 1;
      },
      call(index: number, method: string, args: unknown[]) {
        return workers[index].call(method, args);
      },
      event(index: number, name: string) {
        return workers[index].event(name);
      },
      close() {
        workers.forEach((worker) => worker.close());
      },
    };
  }, createWorkerRequests.toString());
  disposables.defer(async () => {
    await lab.evaluate((lab) => lab.close());
    await lab.dispose();
  });
  return {
    requests: diagnostics.requests,
    async create() {
      const index = await lab.evaluate((lab) => lab.create());
      return {
        call: (method: string, ...args: unknown[]) =>
          lab.evaluate(
            (lab, input) => lab.call(input.index, input.method, input.args),
            { index, method, args },
          ),
        event: (name: string) =>
          lab.evaluate((lab, input) => lab.event(input.index, input.name), {
            index,
            name,
          }),
      };
    },
  };
}
