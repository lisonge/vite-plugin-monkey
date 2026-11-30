import path from 'node:path';
import {
  resolveResourceLoader,
  validateShape,
  validateUserscript,
} from './validate.ts';
import { getProjectPkg } from '../utils/pkg.ts';
import type { MonkeyOptions } from './types.ts';
import type { NormalizedConfig } from './resolved.ts';
function clone<T>(value: T): T {
  if (value instanceof RegExp) return new RegExp(value) as T;
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, clone(v)]),
    ) as T;
  return value;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export async function normalizeConfig(
  input: MonkeyOptions,
  root: string,
): Promise<NormalizedConfig> {
  validateShape(input);
  const externalResources = Object.fromEntries(
    Object.entries(input.externalResources ?? {}).map(([name, value]) => [
      name,
      { ...value, loader: resolveResourceLoader(name, value.loader) },
    ]),
  );
  if (!input.entry || typeof input.entry !== 'string')
    throw new Error('[plugin-monkey] entry must be a file path');
  const project = await getProjectPkg(root);
  const userscript = input.userscript === undefined ? {} : input.userscript;
  validateUserscript(userscript);
  let publicPath: string | undefined;
  if (input.assetPublicPath !== undefined) {
    const url = new URL(input.assetPublicPath);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error(
        '[plugin-monkey] assetPublicPath must be an absolute HTTP(S) directory URL without credentials, query or fragment',
      );
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    publicPath = url.href;
  }
  const script =
    input.scriptFile ??
    (project.name?.replace(/^@/, '').replaceAll('/', '-') ?? 'user') +
      '.user.js';
  const meta =
    input.metaFile === true
      ? script.replace(/(?:\.user)?\.js$/, '') + '.meta.js'
      : typeof input.metaFile === 'string'
        ? input.metaFile
        : undefined;
  for (const file of [script, meta])
    if (file && (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')))
      throw new Error(
        '[plugin-monkey] Output filename must stay inside outDir',
      );
  if (script === meta)
    throw new Error('[plugin-monkey] metaFile must differ from scriptFile');
  return freeze(
    clone({
      entry: path.resolve(root, input.entry),
      userscript,
      project,
      devNamePrefix: input.devNamePrefix ?? '[dev] ',
      scriptFile: script,
      metaFile: meta,
      assetPublicPath: publicPath,
      externalGlobals: input.externalGlobals ?? {},
      externalResources,
      externalImports: input.externalImports ?? {},
      cssInject: input.cssInject ?? 'auto',
    }),
  );
}
