import path from 'node:path';
import { resolveResources, validateOptions } from './validate.ts';
import { getProjectPkg } from '../utils/pkg.ts';
import { resolveCssInject } from '../runtime/css.ts';
import type { MonkeyOptions } from './types.ts';
import type { NormalizedConfig, SharedConfig } from './resolved.ts';
import { resolveImportCache } from '../permissions/grants.ts';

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
  if (typeof value === 'string') return value;

  const result = value(scriptFile);
  if (typeof result !== 'string' || !result)
    throw new Error(`[plugin-monkey] ${key} must return a non-empty string`);
  return result;
}

async function sharedConfig(
  input: MonkeyOptions,
  root: string,
): Promise<SharedConfig> {
  return {
    entry: path.resolve(root, input.entry),
    userscript: input.userscript ?? {},
    transformMetadata: input.transformMetadata,
    project: await getProjectPkg(root),
    autoImportGmApi: input.autoImportGmApi ?? false,
    nativeGlobals: {
      names: [...new Set(input.nativeGlobals?.names ?? [])],
      source: input.nativeGlobals?.source ?? 'iframe',
    },
    devNamePrefix: input.devNamePrefix ?? '[dev] ',
  };
}

export async function normalizeDevConfig(input: MonkeyOptions, root: string) {
  validateOptions(input);
  return frozenCopy(await sharedConfig(input, root));
}

export async function normalizeConfig(
  input: MonkeyOptions,
  root: string,
  watch = false,
): Promise<NormalizedConfig> {
  validateOptions(input, watch);
  const shared = await sharedConfig(input, root);
  const cssInject = resolveCssInject(input.cssInject);
  const externalResources = resolveResources(input.externalResources);
  const externalImports = Object.fromEntries(
    Object.entries(input.externalImports ?? {}).map(
      ([name, { url, resource }]) => [
        name,
        {
          url,
          resource: resolveImportCache(shared.userscript.grant, resource),
        },
      ],
    ),
  );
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
    (shared.project.name?.replace(/^@/, '').replaceAll('/', '-') ?? 'user') +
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
    ...shared,
    scriptFile: script,
    metaFile: meta,
    localFile: local,
    assetPublicPath: publicPath,
    cssInject,
    externalGlobals: input.externalGlobals ?? {},
    externalImports,
    externalResources,
  });
}
