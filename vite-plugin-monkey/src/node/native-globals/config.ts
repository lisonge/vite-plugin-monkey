import { parseSync } from 'vite';
import type { MonkeyOptions } from '../config/types.ts';

export const nativeGlobalsId = 'virtual:monkey-native-globals';
export const resolvedNativeGlobalsId = '\0' + nativeGlobalsId;
export const nativeGlobalsBootstrapId = nativeGlobalsId + '-bootstrap';

export function validateNativeGlobals(input: MonkeyOptions) {
  if (
    input.nativeGlobalsSource !== undefined &&
    !['iframe', 'polyfill'].includes(input.nativeGlobalsSource)
  )
    throw new Error(
      "[plugin-monkey] Invalid nativeGlobalsSource. Expected 'iframe' or 'polyfill'.",
    );
  if (input.nativeGlobals === undefined) return;
  if (!Array.isArray(input.nativeGlobals))
    throw new Error('[plugin-monkey] nativeGlobals must be a string array');
  for (const name of input.nativeGlobals) {
    if (
      typeof name !== 'string' ||
      !/^[A-Za-z_$][\w$]*$/.test(name) ||
      parseSync('binding.js', `let ${name};`, { sourceType: 'module' }).errors
        .length
    )
      throw new Error('[plugin-monkey] Invalid nativeGlobals name: ' + name);
  }
}
