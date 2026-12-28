import { minify } from 'vite';

/** Print readable JavaScript without comments, preserving names and expressions. */
export async function formatScript(code: string) {
  const result = await minify('userscript.js', code, {
    compress: false,
    mangle: false,
    codegen: { removeWhitespace: false },
  });
  return result.code;
}
