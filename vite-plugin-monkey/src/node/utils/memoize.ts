/** Reuse pending promises as well as resolved values. */
export function memoize<K, V extends object>(load: (key: K) => V) {
  const cache = new Map<K, V>();
  return (key: K) => {
    let value = cache.get(key);
    if (!value) {
      value = load(key);
      cache.set(key, value);
    }
    return value;
  };
}
