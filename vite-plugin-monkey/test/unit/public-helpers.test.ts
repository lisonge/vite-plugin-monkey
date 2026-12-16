import path from 'node:path';
import { expect, test, vi } from 'vitest';
import {
  npmCdn,
  gmAutoImportPreset,
  scriptDataUrl,
} from '../../src/node/index.ts';
import type { NpmCdnOptions } from '../../src/node/index.ts';
import { registerResource } from '../../src/node/assets/resources.ts';
import { resolveDependency } from '../../src/node/dependencies/resolve.ts';
import { gmIdentifiers } from '../../src/node/permissions/names.ts';
import { createWorkerRequests } from '../fixtures/shared/worker-requests.ts';

test('CDN links expose their path, local mapping and URL resolver', async () => {
  const context = {
    name: '@scope/pkg',
    version: '1.2.3',
    importName: '@scope/pkg/feature',
    resolveName: 'feature.js',
  };
  for (const [provider, base] of [
    ['jsdelivr', 'https://cdn.jsdelivr.net/npm/@scope/pkg@1.2.3'],
    ['unpkg', 'https://unpkg.com/@scope/pkg@1.2.3'],
    ['jsdelivrFastly', 'https://fastly.jsdelivr.net/npm/@scope/pkg@1.2.3'],
    ['cdnjs', 'https://cdnjs.cloudflare.com/ajax/libs/@scope/pkg/1.2.3'],
    ['npmmirror', 'https://registry.npmmirror.com/@scope/pkg/1.2.3/files'],
  ] as const) {
    const { url: link } = npmCdn[provider]();
    expect(link.path).toBeUndefined();
    if (provider === 'cdnjs') expect(link.local).toBe(false);
    else expect(link).not.toHaveProperty('local');
    expect(await link.resolve(context)).toBe(base + '/feature.js');
    const { url: explicit } = npmCdn[provider]({ path: 'dist/browser.js' });
    expect(explicit.path).toBe('dist/browser.js');
    expect(await explicit.resolve(context)).toBe(base + '/dist/browser.js');
    const { resolve } = explicit;
    expect(await resolve(context)).toBe(base + '/dist/browser.js');
    const copy = { ...explicit, path: 'entry.js' };
    expect(await copy.resolve(context)).toBe(base + '/entry.js');
  }
});

test('CDN helpers keep dependency options separate from the URL', () => {
  const { url, ...resource } = npmCdn.jsdelivr({
    path: 'dist/theme.css',
    name: 'theme',
    loader: 'css',
  });
  expect(resource).toEqual({ name: 'theme', loader: 'css' });
  expect(url).toEqual({
    path: 'dist/theme.css',
    resolve: expect.any(Function),
  });
  expect(npmCdn.unpkg({ resource: false })).toEqual({
    url: expect.any(Object),
    resource: false,
  });
  expect(npmCdn.jsdelivr()).toEqual({ url: expect.any(Object) });
});

test('CDN scripts wrap the link only on the requested side', () => {
  const before = 'globalThis.message = "初始化 #1 & 2";';
  const after = 'globalThis.Vue = Vue;';
  for (const cdn of Object.values(npmCdn)) {
    const options = { name: 'Vue', path: 'dist/vue.global.js' };
    const link = expect.objectContaining({
      path: options.path,
      resolve: expect.any(Function),
    });
    expect(cdn({ ...options, before })).toEqual({
      name: 'Vue',
      url: [scriptDataUrl(before), link],
    });
    expect(cdn({ ...options, after })).toEqual({
      name: 'Vue',
      url: [link, scriptDataUrl(after)],
    });
    expect(cdn({ ...options, before: undefined, after: undefined })).toEqual({
      name: 'Vue',
      url: link,
    });
  }
});

test('only package-backed CDN links expose a local file candidate', async () => {
  const root = path.resolve('node_modules/example');
  const resolvePackage = async (
    importName: string,
    resolveName = 'entry.js',
  ) => ({
    root,
    pkg: { name: 'example', version: '1.0.0', importName, resolveName },
  });
  const local = await resolveDependency(
    resolvePackage,
    'example',
    npmCdn.unpkg().url,
  );
  expect(local.localFile).toBe(path.join(root, 'entry.js'));
  for (const link of [
    { resolve: () => 'https://example.test/entry.js' },
    { local: true, resolve: () => 'https://example.test/entry.js' },
  ]) {
    const result = await resolveDependency(resolvePackage, 'example', link);
    expect(result.localFile).toBe(local.localFile);
  }
  const explicit = await resolveDependency(
    resolvePackage,
    'example',
    npmCdn.jsdelivr({ path: 'dist/browser.js' }).url,
  );
  expect(explicit.localFile).toBe(path.join(root, 'dist/browser.js'));
  for (const dependency of [
    npmCdn.cdnjs().url,
    'https://example.test/a.js',
    { local: false, resolve: () => 'https://example.test/b.js' },
  ]) {
    const result = await resolveDependency(
      resolvePackage,
      'example',
      dependency,
    );
    expect(result.localFile).toBeUndefined();
  }
});

test.each([
  [{ provider: 'unpkg' }, /Unknown npmCdn.provider/],
  [{ path: 42 }, /npmCdn.path/],
  [{ before: true }, /npmCdn.before/],
  [{ after: ['code'] }, /npmCdn.after/],
  [{ extra: true }, /Unknown npmCdn.extra/],
  [{ url: 'https://example.test' }, /Unknown npmCdn.url/],
] as const)('CDN helpers reject invalid options: %j', (options, error) => {
  expect(() => npmCdn.jsdelivr(options as unknown as NpmCdnOptions)).toThrow(
    error,
  );
});

test('each auto-import preset includes all GM APIs in an independent list', () => {
  const preset = gmAutoImportPreset();
  expect(preset).toEqual({
    from: '$',
    imports: ['GM', 'unsafeWindow', 'userWindow', ...gmIdentifiers],
  });
  preset.imports.length = 0;
  expect(gmAutoImportPreset().imports).toContain('GM_getTabs');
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
