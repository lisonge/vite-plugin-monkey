import assert from 'node:assert/strict';
import { test } from '../support/fixture.ts';

test.for([false, true, 'auto'] as const)(
  'development resolves mapped static and dynamic imports locally: resource=%s',
  async (resource, { project }) => {
    await project.write({
      'main.js': `import { answer } from 'fixture-lib'; globalThis.answer = answer; globalThis.load = () => import('fixture-lib');`,
      'node_modules/fixture-lib/package.json':
        '{"name":"fixture-lib","main":"index.js"}',
      'node_modules/fixture-lib/index.js': 'export const answer = 42;',
    });
    const { server } = await project.serve({
      externalImports: {
        'fixture-lib': {
          resource,
          url: {
            local: false,
            resolve: () => {
              throw new Error('build-only resolver called in dev');
            },
          },
        },
      },
    });
    const transformed = await server.transformRequest('/main.js');
    assert.ok(transformed);
    assert.match(transformed.code, /node_modules\/fixture-lib\/index.js/);
  },
);
