export const blobUrlExpression = `(data, type = 'text/javascript') =>
  URL.createObjectURL(new Blob([data], { type }))`;

/** Publish the promise before reading the resource and retain failures in the cache. */
export const resourceImporter = (blobUrl: string, cache: string) =>
  `name => ${cache}[name] ??= Promise.resolve().then(() => {
    const url = ${blobUrl}(GM_getResourceText(name));
    return import(url).finally(() => URL.revokeObjectURL(url));
  })`;
