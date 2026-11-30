/** Serialized into the userscript or Worker; each execution context owns its cache. */
export function createResourceImporter(
  read: (name: string) => string | ArrayBuffer | Promise<string | ArrayBuffer>,
  staticUrls?: Map<string, string>,
) {
  const cache = new Map<string, Promise<Record<string, unknown>>>();
  return (name: string) => {
    let pending = cache.get(name);
    if (!pending) {
      pending = Promise.resolve().then(async () => {
        const existing = staticUrls?.get(name);
        const url =
          existing ??
          URL.createObjectURL(
            new Blob([await read(name)], { type: 'text/javascript' }),
          );
        try {
          return await import(/* @vite-ignore */ url);
        } finally {
          if (!existing) URL.revokeObjectURL(url);
        }
      });
      cache.set(name, pending);
    }
    return pending;
  };
}
