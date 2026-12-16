/** Emit an object property, including keywords allowed as IdentifierNames. */
export function stringifyKey(key: string): string {
  if (key === '__proto__') return '["__proto__"]';
  return /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(key)
    ? key
    : JSON.stringify(key);
}

/** JavaScript source for plugin-generated plain data, never a JSON payload. */
export function stringifyLiteral(value: unknown): string {
  if (Array.isArray(value)) {
    const items = Array.from(value, (item) => stringifyLiteral(item ?? null));
    return '[' + items.join(',') + ']';
  }
  if (value !== null && typeof value === 'object') {
    const properties = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => stringifyKey(key) + ':' + stringifyLiteral(item));
    return '{' + properties.join(',') + '}';
  }
  return JSON.stringify(value);
}

export const stringifyFunction = <Args extends unknown[]>(
  fn: (...args: Args) => unknown,
  ...args: NoInfer<Args>
) => {
  return `;(${fn})(${args
    .map((value) =>
      value === undefined
        ? 'void 0'
        : (JSON.stringify(value, (_key, item) => {
            if (['function', 'symbol', 'bigint'].includes(typeof item))
              throw new TypeError(
                '[plugin-monkey] Function arguments must be JSON-serializable or undefined',
              );
            return item;
          }) ?? 'void 0'),
    )
    .join(',')});`;
};
