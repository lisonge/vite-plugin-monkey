import assert from 'node:assert/strict';
import { build } from 'vite';
import type { NativeGlobalsSource } from '../config/types.ts';
import { nativeGlobalsId, resolvedNativeGlobalsId } from './config.ts';
import { iframeGlobalsExpression, nativeGlobalsModule } from './module.ts';
import { resolvePolyfill } from './polyfill.ts';

/** Initialize before the userscript module registry, which itself uses globals. */
export async function buildNativeGlobals(
  names: readonly string[],
  source: NativeGlobalsSource,
  root: string,
) {
  if (source === 'iframe' || !names.some(resolvePolyfill))
    return iframeGlobalsExpression(names);
  const output = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'plugin-monkey:native-globals-bootstrap',
        resolveId(id) {
          if (id === nativeGlobalsId) return resolvedNativeGlobalsId;
        },
        load(id) {
          if (id === resolvedNativeGlobalsId)
            return nativeGlobalsModule(names, source);
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      target: 'esnext',
      rolldownOptions: {
        input: nativeGlobalsId,
        preserveEntrySignatures: 'strict',
        output: { format: 'iife', name: '_nativeGlobals', exports: 'named' },
      },
    },
  });
  assert.ok(!Array.isArray(output) && 'output' in output);
  const chunks = output.output.filter((item) => item.type === 'chunk');
  assert.equal(chunks.length, 1);
  return `(() => {\n${chunks[0].code}\nreturn _nativeGlobals;\n})()`;
}
