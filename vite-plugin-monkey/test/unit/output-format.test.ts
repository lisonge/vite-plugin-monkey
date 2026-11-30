import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from 'vitest';
import { parseSync } from 'vite';
import { formatScript } from '../../src/node/build/minify.ts';

test('readable output removes comments without changing names or literal contents', async () => {
  const source = [
    '//#region source.js',
    '/*! license comment */',
    '',
    '',
    'function readableName() {',
    '  // ordinary comment',
    '  const text = `first',
    '',
    '// literal comment',
    '/* literal block */',
    'last`;',
    '  const raw = String.raw`line\nnext`;',
    '  const pattern = /https?:[/][/]/;',
    "  return { text, raw, matches: pattern.test('https://example.test') };",
    '}',
    'globalThis.result = readableName();',
    '//#endregion',
  ].join('\n');
  const formatted = await formatScript(source);
  assert.equal(parseSync('output.js', formatted).comments.length, 0);
  assert.match(formatted, /function readableName\(\) \{\n\tconst text/);
  const evaluate = (code: string) => {
    const context = vm.createContext({});
    vm.runInContext(code, context);
    return JSON.stringify(context.result);
  };
  assert.equal(evaluate(formatted), evaluate(source));
});
