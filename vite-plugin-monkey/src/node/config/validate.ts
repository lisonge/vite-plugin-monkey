import type {
  DependencyUrl,
  MonkeyOptions,
  ResourceLoader,
  Userscript,
} from './types.ts';
import { isGrantValue } from '../permissions/grants.ts';
import { fields } from '../metadata/schema.ts';
import { validateNativeGlobals } from '../native-globals/config.ts';

function assertObject(value: unknown, name: string): asserts value is object {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('[plugin-monkey] ' + name + ' must be an object');
}

export function assertKnownKeys(
  value: unknown,
  allowed: string[],
  name: string,
) {
  assertObject(value, name);
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw new Error('[plugin-monkey] Unknown ' + name + '.' + key);
}

function inferResourceLoader(name: string): ResourceLoader | undefined {
  const query = new URLSearchParams(name.split('?')[1]?.split('#')[0]);
  const inferred = (['url', 'raw'] as const).filter((value) =>
    query.has(value),
  );
  if (inferred.length === 1) return inferred[0];
  if (inferred.length > 1)
    throw new Error(
      `[plugin-monkey] Missing resource loader ${name}; specify loader or use an unambiguous ?url or ?raw query`,
    );
}

function validateUserscript(userscript: Userscript) {
  assertKnownKeys(userscript, Object.keys(fields), 'userscript');
  const grant = userscript.grant;
  if (
    grant !== undefined &&
    typeof grant !== 'function' &&
    !isGrantValue(grant)
  )
    throw new Error(
      '[plugin-monkey] userscript.grant must be none, an array of supported grant names or a function',
    );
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
const scalarOptions = [
  ['transformMetadata', 'function'],
  ['autoImportGmApi', 'boolean'],
  ['devNamePrefix', 'string'],
  ['scriptFile', 'string'],
  ['assetPublicPath', 'string'],
] as const;
const dependencyOptions = [
  'externalGlobals',
  'externalResources',
  'externalImports',
] as const;

export function validateOptions(input: MonkeyOptions, watch = false) {
  assertKnownKeys(
    input,
    [
      'entry',
      'userscript',
      ...scalarOptions.map(([key]) => key),
      ...dependencyOptions,
      'metaFile',
      'localFile',
      'cssInject',
      'nativeGlobals',
    ],
    'options',
  );
  if (!input.entry || typeof input.entry !== 'string')
    throw new Error('[plugin-monkey] entry must be a file path');
  if (input.userscript !== undefined) validateUserscript(input.userscript);
  if (input.nativeGlobals !== undefined) {
    assertKnownKeys(input.nativeGlobals, ['names', 'source'], 'nativeGlobals');
    validateNativeGlobals(input.nativeGlobals, input.autoImportGmApi);
  }
  const scalar = (value: unknown, type: string, name: string) => {
    if (value !== undefined && typeof value !== type)
      throw new Error('[plugin-monkey] Invalid ' + name);
  };
  for (const [key, type] of scalarOptions) scalar(input[key], type, key);
  if (input.scriptFile === '')
    throw new Error('[plugin-monkey] scriptFile cannot be empty');
  for (const key of ['metaFile', 'localFile'] as const) {
    if (key === 'localFile' && !watch) continue;
    const file = input[key];
    if (
      file !== undefined &&
      typeof file !== 'boolean' &&
      typeof file !== 'function' &&
      !(typeof file === 'string' && file)
    )
      throw new Error('[plugin-monkey] Invalid ' + key);
  }
  if (
    input.cssInject !== undefined &&
    typeof input.cssInject !== 'function' &&
    typeof input.cssInject !== 'string'
  )
    throw new Error(
      '[plugin-monkey] Invalid cssInject: expected a function or a callable JavaScript expression',
    );
  for (const field of dependencyOptions) {
    if (input[field] !== undefined) assertObject(input[field], field);
  }
  for (const [name, value] of Object.entries(input.externalImports ?? {})) {
    assertKnownKeys(value, ['url', 'resource'], 'externalImports.' + name);
    if (!isUrl(value.url))
      throw new Error('[plugin-monkey] Invalid external import ' + name);
    if (value.resource !== 'auto')
      scalar(
        value.resource,
        'boolean',
        'externalImports.' + name + '.resource',
      );
    if (Object.hasOwn(input.externalResources ?? {}, name))
      throw new Error(
        `[plugin-monkey] Import ${name} cannot appear in both externalImports and externalResources`,
      );
    if (typeof value.url === 'string') validateImportUrl(value.url);
  }
  for (const [name, value] of Object.entries(input.externalGlobals ?? {})) {
    assertKnownKeys(value, ['name', 'url'], 'externalGlobals.' + name);
    if (
      typeof value.name !== 'string' ||
      !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(value.name) ||
      (Array.isArray(value.url)
        ? value.url.some((item) => !isUrl(item))
        : !isUrl(value.url))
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
    assertKnownKeys(
      value,
      ['name', 'url', 'loader'],
      'externalResources.' + name,
    );
    if (!isUrl(value.url))
      throw new Error('[plugin-monkey] Missing resource URL ' + name);
    if (
      value.loader !== undefined &&
      !['css', 'json', 'raw', 'url'].includes(value.loader)
    )
      throw new Error('[plugin-monkey] Invalid resource loader ' + name);
  }
}

export function resolveResources(
  resources: MonkeyOptions['externalResources'],
) {
  return Object.fromEntries(
    Object.entries(resources ?? {}).map(([name, value]) => [
      name,
      { ...value, loader: value.loader ?? inferResourceLoader(name) },
    ]),
  );
}

function isUrl(value: DependencyUrl) {
  if (typeof value === 'string') return value.length > 0;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  assertKnownKeys(value, ['path', 'local', 'resolve'], 'CdnLink');
  return (
    (value.path === undefined || typeof value.path === 'string') &&
    (value.local === undefined || typeof value.local === 'boolean') &&
    typeof value.resolve === 'function'
  );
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
