export const resourceImportPrefix = 'virtual:monkey-import:';
export const autoImportPrefix = resourceImportPrefix + 'auto:';
export const isResourceImport = (id: string) =>
  id.startsWith(resourceImportPrefix);
export const isNativeImport = (specifier: string | undefined) =>
  specifier !== undefined &&
  (/^https?:\/\//i.test(specifier) || isResourceImport(specifier));
export const resourceImportId = (importName: string, url: string) =>
  resourceImportPrefix + encodeURIComponent(JSON.stringify([importName, url]));
export const resourceImportData = (id: string): [string, string] =>
  JSON.parse(decodeURIComponent(id.slice(resourceImportPrefix.length)));
