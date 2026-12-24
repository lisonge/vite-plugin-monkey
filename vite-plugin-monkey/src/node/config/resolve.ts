import path from 'node:path';
import { resolveResources, validateOptions } from './validate.ts';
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
function resolveOutputFile(
  input: MonkeyOptions,
  key: 'metaFile' | 'localFile',
  scriptFile: string,
): string | undefined {
  const value = input[key] === undefined ? key === 'localFile' : input[key];
  if (value === false) return undefined;
  if (value === true) {
    const suffix = key === 'metaFile' ? '.meta.js' : '.local.user.js';
    return scriptFile.replace(/(?:\.user)?\.js$/, '') + suffix;
  }
  if (typeof value === 'string' && value) return value;
  if (typeof value !== 'function')
    throw new Error('[plugin-monkey] Invalid ' + key);

  const result = value(scriptFile);
  if (typeof result !== 'string' || !result)
    throw new Error(`[plugin-monkey] ${key} must return a non-empty string`);
  return result;
}
export async function normalizeConfig(
  input: MonkeyOptions,
  root: string,
  watch = false,
): Promise<NormalizedConfig> {
  validateOptions(input);
  const cssInject = resolveCssInject(input.cssInject);
  const externalResources = resolveResources(input.externalResources);
  const grant = input.userscript?.grant;
  const canCache =
    grant === undefined ||
    typeof grant === 'function' ||
    (Array.isArray(grant) && grant.includes('GM_getResourceText'));
  const externalImports = Object.fromEntries(
    Object.entries(input.externalImports ?? {}).map(
      ([name, { url, resource = 'auto' }]) => [
        name,
        { url, resource: resource === 'auto' && !canCache ? false : resource },
      ],
    ),
  );
  const project = await getProjectPkg(root);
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
  const meta = resolveOutputFile(input, 'metaFile', script);
  const local = watch
    ? resolveOutputFile(input, 'localFile', script)
    : undefined;
  for (const file of [script, meta, local])
    if (file && (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')))
      throw new Error(
        '[plugin-monkey] Output filename must stay inside outDir',
      );
  if (script === meta)
    throw new Error('[plugin-monkey] metaFile must differ from scriptFile');
  if (local && (local === script || local === meta))
    throw new Error(
      '[plugin-monkey] localFile must differ from scriptFile and metaFile',
    );
  return frozenCopy({
    entry: path.resolve(root, input.entry),
    userscript: input.userscript ?? {},
    transformMetadata: input.transformMetadata,
    project,
    devNamePrefix: input.devNamePrefix ?? '[dev] ',
    scriptFile: script,
    metaFile: meta,
    localFile: local,
    assetPublicPath: publicPath,
    externalGlobals: input.externalGlobals ?? {},
    externalResources,
    externalImports,
    cssInject,
    autoImportGmApi: input.autoImportGmApi ?? false,
    nativeGlobals: {
      names: [...new Set(input.nativeGlobals?.names ?? [])],
      source: input.nativeGlobals?.source ?? 'iframe',
    },
  });
}
