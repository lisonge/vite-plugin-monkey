// Read on every use, including explicitly null/undefined defaults. Avoid relying
// on a global Object binding inside user scopes.
export const defaultExpression = (name: string) =>
  `((typeof ${name} === 'function' || typeof ${name} === 'object' && ${name} !== null) && 'default' in ${name} ? ${name}.default : ${name})`;

const hasDefault = `value != null && 'default' in Object(value)`;
export const readDefault = `value => ${hasDefault} ? value.default : value`;

export const namespaceFactory = `value => {
  if (${hasDefault}) return value;
  const ns = { default: value };
  for (const key of Reflect.ownKeys(Object(value)))
    if (Object.prototype.propertyIsEnumerable.call(value, key))
      Object.defineProperty(ns, key, { enumerable: true, get: () => value[key] });
  return ns;
}`;
