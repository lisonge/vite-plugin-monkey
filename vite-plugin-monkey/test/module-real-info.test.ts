import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { jsdelivr, unpkg } from '../src/node/cdn.ts';
import { getModuleRealInfo } from '../src/node/utils/pkg.ts';

const writeJson = (file: string, value: unknown) =>
  fs.writeFile(file, JSON.stringify(value));

// Lays out `fixture-pkg` like preact: the package root has its own
// package.json, and a `sub` directory ships a second package.json with another
// name and version so bundlers can resolve `fixture-pkg/sub`.
test('uses the package root name and version for a subpath with its own package.json', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'monkey-subpkg-'));
  const entry = path.join(root, 'src/main.ts');

  try {
    await fs.mkdir(path.dirname(entry), { recursive: true });
    await fs.writeFile(entry, 'export {};');
    await writeJson(path.join(root, 'package.json'), {
      name: 'app',
      version: '1.0.0',
    });

    const packageDir = path.join(root, 'node_modules/fixture-pkg');
    await fs.mkdir(path.join(packageDir, 'sub'), { recursive: true });
    await writeJson(path.join(packageDir, 'package.json'), {
      name: 'fixture-pkg',
      version: '4.5.6',
      main: 'index.js',
    });
    await fs.writeFile(
      path.join(packageDir, 'index.js'),
      'module.exports = {};',
    );
    await writeJson(path.join(packageDir, 'sub/package.json'), {
      name: 'fixture-pkg-sub',
      version: '0.1.0',
      main: 'dist/sub.js',
    });
    await fs.mkdir(path.join(packageDir, 'sub/dist'), { recursive: true });
    await fs.writeFile(
      path.join(packageDir, 'sub/dist/sub.js'),
      'module.exports = {};',
    );

    const info = await getModuleRealInfo('fixture-pkg/sub', entry);
    assert.equal(info.name, 'fixture-pkg');
    assert.equal(info.version, '4.5.6');

    const [, toUrl] = unpkg('fixtureSub', 'sub/dist/sub.umd.js');
    assert.equal(
      toUrl(info.version, info.name, 'fixture-pkg/sub', info.resolveName),
      'https://unpkg.com/fixture-pkg@4.5.6/sub/dist/sub.umd.js',
    );
    const [, toJsdelivrUrl] = jsdelivr('fixtureSub', 'sub/dist/sub.umd.js');
    assert.equal(
      toJsdelivrUrl(
        info.version,
        info.name,
        'fixture-pkg/sub',
        info.resolveName,
      ),
      'https://cdn.jsdelivr.net/npm/fixture-pkg@4.5.6/sub/dist/sub.umd.js',
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('uses the scoped package root name and version for a subpath', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'monkey-scoped-'));
  const entry = path.join(root, 'src/main.ts');

  try {
    await fs.mkdir(path.dirname(entry), { recursive: true });
    await fs.writeFile(entry, 'export {};');
    await writeJson(path.join(root, 'package.json'), {
      name: 'app',
      version: '1.0.0',
    });

    const packageDir = path.join(root, 'node_modules/@scope/fixture');
    await fs.mkdir(path.join(packageDir, 'sub'), { recursive: true });
    await writeJson(path.join(packageDir, 'package.json'), {
      name: '@scope/fixture',
      version: '2.0.0',
      main: 'index.js',
    });
    await fs.writeFile(
      path.join(packageDir, 'index.js'),
      'module.exports = {};',
    );
    await writeJson(path.join(packageDir, 'sub/package.json'), {
      version: '0.0.1',
      main: 'index.js',
    });
    await fs.writeFile(
      path.join(packageDir, 'sub/index.js'),
      'module.exports = {};',
    );

    const info = await getModuleRealInfo('@scope/fixture/sub', entry);
    assert.equal(info.name, '@scope/fixture');
    assert.equal(info.version, '2.0.0');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
