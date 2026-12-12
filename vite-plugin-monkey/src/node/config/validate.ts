import type { MonkeyOptions, ResourceLoader, Userscript } from './types.ts';
import { grantNames } from '../permissions/names.ts';
import { fields } from '../metadata/schema.ts';
import { validateNativeGlobals } from '../native-globals/config.ts';
export const keys = (value: unknown, allowed: string[], name: string) => {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('[plugin-monkey] ' + name + ' must be an object');
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw new Error('[plugin-monkey] Unknown ' + name + '.' + key);
};
export function resolveResourceLoader(
  name: string,
  loader: ResourceLoader | undefined,
): ResourceLoader {
  if (loader === undefined) {
    const query = new URLSearchParams(name.split('?')[1]?.split('#')[0]);
    const inferred = (['url', 'raw'] as const).filter((value) =>
      query.has(value),
    );
    if (inferred.length === 1) return inferred[0];
    throw new Error(
      `[plugin-monkey] Missing resource loader ${name}; specify loader or use an unambiguous ?url or ?raw query`,
    );
  }
  if (!['css', 'json', 'raw', 'url'].includes(loader))
    throw new Error('[plugin-monkey] Invalid resource loader ' + name);
  return loader;
}
export function validateUserscript(userscript: Userscript) {
  if (
    !userscript ||
    typeof userscript !== 'object' ||
    Array.isArray(userscript)
  )
    throw new Error('[plugin-monkey] userscript must be an object');
  const grant = userscript.grant;
  if (
    grant !== undefined &&
    grant !== 'none' &&
    (!Array.isArray(grant) ||
      grant.some((value) => !grantNames.includes(value)))
  )
    throw new Error(
      '[plugin-monkey] userscript.grant must be none or an array of supported grant names',
    );
  for (const key of Object.keys(userscript))
    if (!Object.hasOwn(fields, key))
      throw new Error('[plugin-monkey] Unknown userscript.' + key);
  if (userscript.unwrap && userscript['top-level-await'])
    throw new Error(
      '[plugin-monkey] userscript.top-level-await cannot be combined with unwrap',
    );
  const extraKeys = Array.isArray(userscript.$extra)
    ? userscript.$extra.map(([name]) => name)
    : Object.keys(userscript.$extra ?? {});
  if (extraKeys.includes('grant'))
    throw new Error(
      '[plugin-monkey] $extra cannot set grant; use userscript.grant',
    );
}
export function validateShape(input: MonkeyOptions) {
  keys(
    input,
    [
      'entry',
      'userscript',
      'devNamePrefix',
      'scriptFile',
      'metaFile',
      'assetPublicPath',
      'externalGlobals',
      'externalResources',
      'externalImports',
      'cssInject',
      'nativeGlobals',
      'nativeGlobalsSource',
    ],
    'options',
  );
  if (!input) throw new Error('[plugin-monkey] options must be an object');
  validateNativeGlobals(input);
  const scalar = (value: unknown, type: string, name: string) => {
    if (value !== undefined && typeof value !== type)
      throw new Error('[plugin-monkey] Invalid ' + name);
  };
  scalar(input.devNamePrefix, 'string', 'devNamePrefix');
  scalar(input.scriptFile, 'string', 'scriptFile');
  if (input.scriptFile === '')
    throw new Error('[plugin-monkey] scriptFile cannot be empty');
  if (
    input.metaFile !== undefined &&
    typeof input.metaFile !== 'boolean' &&
    (typeof input.metaFile !== 'string' || !input.metaFile)
  )
    throw new Error('[plugin-monkey] Invalid metaFile');
  scalar(input.assetPublicPath, 'string', 'assetPublicPath');
  if (
    input.cssInject !== undefined &&
    !['auto', 'gm', 'dom', false].includes(input.cssInject)
  )
    throw new Error('[plugin-monkey] Invalid cssInject');
  for (const field of [
    'externalGlobals',
    'externalResources',
    'externalImports',
  ] as const) {
    const value = input[field];
    if (
      value !== undefined &&
      (!value || typeof value !== 'object' || Array.isArray(value))
    )
      throw new Error('[plugin-monkey] ' + field + ' must be an object');
  }
  const url = (value: unknown) =>
    typeof value === 'function' ||
    (typeof value === 'string' && value.length > 0);
  for (const [name, value] of Object.entries(input.externalImports ?? {})) {
    const options =
      typeof value === 'object' && value !== null ? value : undefined;
    if (options) {
      keys(options, ['url', 'resource'], 'externalImports.' + name);
      scalar(
        options.resource,
        'boolean',
        'externalImports.' + name + '.resource',
      );
    }
    const target = options ? options.url : value;
    if (!url(target))
      throw new Error('[plugin-monkey] Invalid external import ' + name);
    for (const field of ['externalGlobals', 'externalResources'] as const)
      if (Object.hasOwn(input[field] ?? {}, name))
        throw new Error(
          `[plugin-monkey] Import ${name} cannot appear in both externalImports and ${field}`,
        );
    if (typeof target === 'string') validateImportUrl(target);
  }
  for (const [name, value] of Object.entries(input.externalGlobals ?? {})) {
    keys(value, ['global', 'url'], 'externalGlobals.' + name);
    if (
      !value ||
      typeof value.global !== 'string' ||
      !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(value.global) ||
      (Array.isArray(value.url)
        ? value.url.some((item) => !url(item))
        : !url(value.url))
    )
      throw new Error('[plugin-monkey] Invalid external global ' + name);
    if (Object.hasOwn(input.externalResources ?? {}, name))
      throw new Error(
        '[plugin-monkey] Import ' +
          name +
          ' cannot appear in both externalGlobals and externalResources',
      );
  }
  for (const [name, value] of Object.entries(input.externalResources ?? {})) {
    keys(value, ['name', 'url', 'loader'], 'externalResources.' + name);
    if (!value || !url(value.url))
      throw new Error('[plugin-monkey] Missing resource URL ' + name);
  }
}

export function validateImportUrl(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    !/^https?:\/\//i.test(value) ||
    !URL.canParse(value)
  )
    throw new Error(
      '[plugin-monkey] externalImports URLs must be absolute HTTP(S) URLs',
    );
}
