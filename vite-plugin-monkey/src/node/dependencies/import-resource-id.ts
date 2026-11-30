const prefix = 'virtual:user-import:';
export const isResourceImport = (id: string) => id.startsWith(prefix);
export const resourceImportId = (importName: string, url: string) =>
  prefix + encodeURIComponent(JSON.stringify([importName, url]));
export const resourceImportData = (id: string): [string, string] =>
  JSON.parse(decodeURIComponent(id.slice(prefix.length)));
