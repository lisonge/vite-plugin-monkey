// Escape both quote styles so the same content works inside either JS literal.
export const quoteString = (value: string, quote: string) =>
  quote + JSON.stringify(value).slice(1, -1).replaceAll("'", "\\'") + quote;

const nameReg = /[0-9a-zA-Z_]+/g;
const autoPreUnderline = (v: string): string => {
  if (!v) return '_';
  return Number.isInteger(Number(v[0])) ? `_${v}` : v;
};

export const getUpperCaseName = (
  value: string | undefined,
): string | undefined => {
  if (!value) return;
  const list = value.match(nameReg);
  if (!list?.length) return;
  return list
    .map((v, i) => {
      if (i === 0) return autoPreUnderline(v);
      return v[0].toUpperCase() + v.substring(1);
    })
    .join('');
};
