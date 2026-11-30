import { minify, type ResolvedConfig } from 'vite';
import { resolve } from 'import-meta-resolve';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Print readable JavaScript without comments, compression or name mangling. */
export async function formatScript(code: string) {
  return (
    await minify('userscript.js', code, {
      compress: false,
      mangle: false,
      codegen: { removeWhitespace: false },
    })
  ).code;
}

/** Format or compress the finished script without invoking another bundler. */
export async function minifyScript(
  code: string,
  config: Pick<ResolvedConfig, 'build' | 'root'>,
  isModule = false,
) {
  if (!config.build.minify) return formatScript(code);
  if (config.build.minify === 'terser') {
    const { maxWorkers: _, ...options } = config.build.terserOptions ?? {};
    const terser = await import(
      resolve(
        'terser',
        pathToFileURL(path.join(config.root, 'package.json')).href,
      )
    );
    return (
      await terser.minify(code, {
        safari10: true,
        ...options,
        module: isModule,
        toplevel: false,
        sourceMap: false,
      })
    ).code as string;
  }
  return (await minify('userscript.js', code)).code;
}
