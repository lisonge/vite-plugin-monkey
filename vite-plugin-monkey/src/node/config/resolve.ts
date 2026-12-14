import path from 'node:path';
import {
  resolveResourceLoader,
  validateShape,
  validateUserscript,
} from './validate.ts';
import { getProjectPkg } from '../utils/pkg.ts';
import { resolveCssInject } from '../runtime/css.ts';
import type { MonkeyOptions } from './types.ts';
import type { NormalizedConfig } from './resolved.ts';
function frozenCopy<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  const copy =
    value instanceof RegExp
      ? new RegExp(value)
      : Array.isArray(value)
        ? value.map(frozenCopy)
        : Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, frozenCopy(item)]),
          );
  return Object.freeze(copy) as T;
}
function resolveMetaFile(
  metaFile: MonkeyOptions['metaFile'],
  scriptFile: string,
): string | undefined {
  if (metaFile === undefined || metaFile === false) return undefined;
  if (metaFile === true)
    return scriptFile.replace(/(?:\.user)?\.js$/, '') + '.meta.js';
  if (typeof metaFile === 'string') return metaFile;

  const result = metaFile(scriptFile);
  if (typeof result !== 'string' || !result)
    throw new Error('[plugin-monkey] metaFile must return a non-empty string');
  return result;
}
export async function normalizeConfig(
  input: MonkeyOptions,
  root: string,
): Promise<NormalizedConfig> {
  validateShape(input);
  const cssInject = resolveCssInject(input.cssInject);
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
  const meta = resolveMetaFile(input.metaFile, script);
  for (const file of [script, meta])
    if (file && (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')))
      throw new Error(
        '[plugin-monkey] Output filename must stay inside outDir',
      );
  if (script === meta)
    throw new Error('[plugin-monkey] metaFile must differ from scriptFile');
  return frozenCopy({
    entry: path.resolve(root, input.entry),
    userscript,
    transformMetadata: input.transformMetadata,
    project,
    devNamePrefix: input.devNamePrefix ?? '[dev] ',
    scriptFile: script,
    metaFile: meta,
    assetPublicPath: publicPath,
    externalGlobals: input.externalGlobals ?? {},
    externalResources,
    externalImports: input.externalImports ?? {},
    cssInject,
    autoImportGmApi: input.autoImportGmApi ?? false,
    nativeGlobals: [...new Set(input.nativeGlobals ?? [])],
    nativeGlobalsSource: input.nativeGlobalsSource ?? 'iframe',
  });
}
