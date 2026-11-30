import { expect, test, vi } from 'vitest';
import { npmCdn, gmAutoImportPreset } from '../../src/node/index.ts';
import type { NpmCdnOptions } from '../../src/node/index.ts';
import { registerResource } from '../../src/node/assets/resources.ts';
import { createWorkerRequests } from '../fixtures/shared/worker-requests.ts';

test('CDN methods use package versions and optional file overrides', async () => {
  const context = {
    name: '@scope/pkg',
    version: '1.2.3',
    importName: '@scope/pkg',
    resolveName: 'dist/index.js',
  };
  expect(typeof npmCdn).toBe('object');
  const global = npmCdn.jsdelivr({ global: 'Library' });
  expect(global).not.toHaveProperty('type');
  expect(global.global).toBe('Library');
  expect(global.urls).toHaveLength(1);
  const resolve = global.urls[0];
  expect(typeof resolve).toBe('function');
  if (typeof resolve !== 'function') throw new Error('Expected URL resolver');
  expect(await resolve(context)).toBe(
    'https://cdn.jsdelivr.net/npm/@scope/pkg@1.2.3/dist/index.js',
  );
  const resource = npmCdn.unpkg({
    loader: 'raw',
    path: 'global.js',
  });
  expect(resource).not.toHaveProperty('type');
  expect(resource.loader).toBe('raw');
  if (typeof resource.url !== 'function')
    throw new Error('Expected URL resolver');
  expect(await resource.url(context)).toBe(
    'https://unpkg.com/@scope/pkg@1.2.3/global.js',
  );
  const fastly = npmCdn.jsdelivrFastly({
    loader: 'json',
  });
  expect(fastly.loader).toBe('json');
  if (typeof fastly.url !== 'function')
    throw new Error('Expected URL resolver');
  expect(await fastly.url(context)).toContain(
    'https://fastly.jsdelivr.net/npm/',
  );
  const cdnjs = npmCdn.cdnjs({
    global: 'jQuery',
    path: 'jquery.min.js',
  });
  const jqueryUrl = cdnjs.urls[0];
  if (typeof jqueryUrl !== 'function') throw new Error('Expected URL resolver');
  expect(
    await jqueryUrl({
      name: 'jquery',
      version: '3.7.1',
      importName: 'jquery',
      resolveName: 'dist/jquery.js',
    }),
  ).toBe('https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js');
  const npmmirror = npmCdn.npmmirror({ loader: 'raw' });
  if (typeof npmmirror.url !== 'function')
    throw new Error('Expected URL resolver');
  expect(await npmmirror.url(context)).toBe(
    'https://registry.npmmirror.com/@scope/pkg/1.2.3/files/dist/index.js',
  );
});

test.each([
  undefined,
  {},
  { path: 'dist/library.js' },
  { global: 'Library', loader: 'raw' },
  { global: 'Library', loader: { entry: './loader.ts' } },
])('CDN helpers require exactly one loading method: %j', (options) => {
  expect(() => npmCdn.jsdelivr(options as unknown as NpmCdnOptions)).toThrow(
    'npmCdn requires exactly one of global or loader',
  );
});

test.each([
  [{ loader: 'raw', provider: 'unpkg' }, /Unknown npmCdn.provider/],
  [{ global: 'Library', path: 42 }, /npmCdn.path/],
  [{ global: 'Library', extra: true }, /Unknown npmCdn.extra/],
] as const)('CDN helpers reject invalid options: %j', (options, error) => {
  expect(() => npmCdn.jsdelivr(options as unknown as NpmCdnOptions)).toThrow(
    error,
  );
});

test('auto-import presets are independent and select manager capabilities', () => {
  const common = gmAutoImportPreset();
  expect(common).toEqual({
    from: '$',
    imports: ['GM', 'unsafeWindow', 'monkeyWindow'],
  });
  common.imports.push('changed');
  expect(gmAutoImportPreset().imports).not.toContain('changed');
  expect(gmAutoImportPreset({ manager: 'tampermonkey' }).imports).toContain(
    'GM_getTabs',
  );
  expect(
    gmAutoImportPreset({ manager: 'violentmonkey' }).imports,
  ).not.toContain('GM_getTabs');
  expect(gmAutoImportPreset({ manager: 'greasemonkey' }).imports).toEqual(
    gmAutoImportPreset().imports,
  );
});

test.each(['__proto__', 'constructor', 'toString'])(
  'resource %s is an own entry and still detects conflicts',
  (name) => {
    const resources = Object.create(null);
    registerResource(resources, {}, name, 'https://example.test/a');
    expect(Object.entries(resources)).toEqual([
      [name, 'https://example.test/a'],
    ]);
    expect(Object.getPrototypeOf(resources)).toBe(null);
    expect(() =>
      registerResource(
        resources,
        Object.fromEntries([[name, 'https://example.test/other']]),
        name,
        'https://example.test/a',
      ),
    ).toThrow('Conflicting');
    registerResource(resources, {}, name, 'https://example.test/a');
    expect(() =>
      registerResource(resources, {}, name, 'https://example.test/b'),
    ).toThrow('Conflicting');
  },
);

test('concurrent Worker event waiters all settle and the next event waits again', async () => {
  const requests = createWorkerRequests();
  const first = requests.event('ready');
  const second = requests.event('ready');
  requests.resolveEvent('ready', 42);
  expect(await Promise.all([first, second])).toEqual([42, 42]);
  const next = requests.waitEvent('ready');
  expect(requests.isWaiting('ready')).toBe(true);
  const rejected = expect(next).rejects.toThrow('stopped');
  const other = expect(requests.waitEvent('ready')).rejects.toThrow('stopped');
  requests.fail(new Error('stopped'));
  await Promise.all([rejected, other]);
  expect(requests.isWaiting('ready')).toBe(false);
});

test('Worker waiters time out together, clean up and accept empty errors', async () => {
  vi.useFakeTimers();
  try {
    const requests = createWorkerRequests();
    const first = expect(requests.waitEvent('ready')).rejects.toThrow(
      'timed out',
    );
    const second = expect(requests.waitEvent('ready')).rejects.toThrow(
      'timed out',
    );
    await vi.advanceTimersByTimeAsync(8000);
    await Promise.all([first, second]);
    expect(requests.isWaiting('ready')).toBe(false);
    const next = requests.waitEvent('ready');
    requests.resolveEvent('ready', 42);
    expect(await next).toBe(42);
    const request = requests.request();
    const failed = expect(request.response).rejects.toThrow('');
    requests.receive({ id: request.id, error: '' });
    await failed;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
