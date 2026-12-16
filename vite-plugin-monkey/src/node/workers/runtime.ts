import { stringifyLiteral } from '../runtime/serialize.ts';
import { quoteString } from '../utils/code.ts';

export interface WorkerAssets {
  mimeTypes: Record<string, string>;
  inline?: Record<string, string>;
}

export const assetExtension = (name: string) =>
  name
    .slice(name.lastIndexOf('.') + 1)
    .replace(/:\d+$/, '')
    .toLowerCase();

export interface WorkerRuntimeFeatures {
  entries: boolean;
  imports: boolean;
  assets?: WorkerAssets;
}

// Manager Blob URLs are ready to use. Decode data URLs without treating
// percent-encoded bytes as UTF-8, since the payload can be binary.
const readExternalAsset = String.raw`
    const url = GM_getResourceURL(name, false);
    if (url?.startsWith('blob:')) return url;
    const [, meta, data] = url?.match(/^data:([^,]*),(.*)$/s) ?? [];
    if (data === undefined) throw new Error('Missing local Worker resource: ' + name);
    const binary = /;base64$/i.test(meta)
      ? atob(data)
      : data.replace(/[^\x00-\x7f]+/g, encodeURIComponent)
            .replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));`;

type Local = (hint: string, expression: string) => string;

function assetRuntime(
  { mimeTypes, inline }: WorkerAssets,
  blobUrl: string,
  local: Local,
) {
  const types = local('mimeTypes', stringifyLiteral(mimeTypes));
  const extension = local('extension', assetExtension.toString());
  const data = inline ? local('inline', stringifyLiteral(inline)) : undefined;
  return local(
    'assetUrl',
    `name => {
    ${data ? `const binary = atob(${data}[name]);` : readExternalAsset}
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    return ${blobUrl}(bytes, ${types}[${extension}(name)] ?? 'application/octet-stream');
  }`,
  );
}

export function workerRuntimeExpression(
  { entries, imports, assets }: WorkerRuntimeFeatures,
  blobUrl: string,
  local: Local,
): string {
  // Numeric entry IDs and string dependency names share one URL cache.
  const urls = local('urls', '{}');
  const readText =
    entries || imports
      ? local(
          'readText',
          `name => {
    const text = GM_getResourceText(name);
    if (typeof text !== 'string') throw new Error('Missing Worker resource: ' + name);
    return text;
  }`,
        )
      : undefined;
  const entry = entries
    ? `typeof code === 'string' ? code : ${readText}(code.resource)`
    : 'code';
  const options = `{ ...options, type: 'module' }`;
  if (!assets && !imports)
    return `({ id, code }, options) => new Worker(${urls}[id] ??= ${blobUrl}(${entry}), ${options})`;

  const literal = local('literal', quoteString.toString());
  const moduleUrl = `${blobUrl}(${readText}(name))`;
  let dependencyUrl = moduleUrl;
  if (assets) {
    const assetUrl = assetRuntime(assets, blobUrl, local) + '(name)';
    dependencyUrl = imports
      ? `name.startsWith('asset:') ? ${assetUrl} : ${moduleUrl}`
      : assetUrl;
  }

  return `({ id, code, dependencies = [] }, options) => {
    if (!${urls}[id]) {
      ${entries ? `code = ${entry};` : ''}
      for (const name of dependencies) {
        const url = ${urls}[name] ??= ${dependencyUrl};
        for (const quote of ['"', "'"])
          code = code.replaceAll(${literal}(name, quote), () => ${literal}(url, quote));
      }
      ${urls}[id] = ${blobUrl}(code);
    }
    return new Worker(${urls}[id], ${options});
  }`;
}
