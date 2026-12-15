import { parseSync } from 'vite';
import type { NativeGlobalsOptions } from '../config/types.ts';
import { gmApiNames } from '../permissions/names.ts';

export const nativeGlobalsId = 'virtual:monkey-native-globals';
export const resolvedNativeGlobalsId = '\0' + nativeGlobalsId;
export const nativeGlobalsBootstrapId = nativeGlobalsId + '-bootstrap';

export function validateNativeGlobals(
  { names, source }: NativeGlobalsOptions,
  autoImportGmApi?: boolean,
) {
  if (source !== undefined && !['iframe', 'polyfill'].includes(source))
    throw new Error(
      "[plugin-monkey] Invalid nativeGlobals.source. Expected 'iframe' or 'polyfill'.",
    );
  if (!Array.isArray(names))
    throw new Error(
      '[plugin-monkey] nativeGlobals.names must be a string array',
    );
  for (const name of names) {
    if (autoImportGmApi && gmApiNames.includes(name))
      throw new Error(
        `[plugin-monkey] ${name} cannot be provided by both nativeGlobals.names and autoImportGmApi`,
      );
    if (
      typeof name !== 'string' ||
      !/^[A-Za-z_$][\w$]*$/.test(name) ||
      parseSync('binding.js', `let ${name};`, { sourceType: 'module' }).errors
        .length
    )
      throw new Error(
        '[plugin-monkey] Invalid identifier in nativeGlobals.names: ' + name,
      );
  }
}
