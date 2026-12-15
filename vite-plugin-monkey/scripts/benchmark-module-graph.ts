// Run each sample in a fresh process so maxRSS belongs to a single build.
// node vite-plugin-monkey/scripts/benchmark-module-graph.ts 400 [--native]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { build } from 'vite';
import monkey from '../src/node/index.ts';

const count = Number(process.argv[2] ?? 400);
assert.ok(Number.isInteger(count) && count > 0);
const native = process.argv.includes('--native');
const modules = Array.from({ length: count }, (_, i) => `graph:${i}`);
const entry = 'benchmark-entry.js';
const source = modules.map((id) => `() => import("${id}")`).join(',');
const body = Array.from(
  { length: 80 },
  (_, i) => `value = Math.imul(value ^ ${i}, 31);`,
).join('\n');
let chunks = 0;
const start = performance.now();
const output = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'silent',
  build: { write: false, minify: false },
  plugins: [
    {
      name: 'benchmark-graph',
      resolveId(id) {
        if (id.endsWith(entry)) return entry;
        if (id.startsWith('graph:')) return id;
      },
      load(id) {
        if (id === entry) return `globalThis.loaders = [${source}];`;
        if (id.startsWith('graph:'))
          return `export function run(value) { ${body} return value + ${id.slice(6)}; }`;
      },
      generateBundle(_, bundle) {
        chunks = Object.values(bundle).filter(
          (file) => file.type === 'chunk',
        ).length;
      },
    },
    monkey({ entry, nativeGlobals: native ? { names: ['Math'] } : undefined }),
  ],
});
const ms = Math.round(performance.now() - start);
const peakMiB = Math.round(process.resourceUsage().maxRSS / 1024);
assert.equal(chunks, count + 1);
assert.ok(!Array.isArray(output) && 'output' in output);
const script = output.output.find((file) => file.type === 'chunk');
assert.ok(script);
const hash = createHash('sha256').update(script.code).digest('hex');
console.log(JSON.stringify({ chunks, native, ms, peakMiB, hash }));
