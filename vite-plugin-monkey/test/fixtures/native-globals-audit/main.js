/* global Observable, compositeKey, compositeSymbol, document, self, window */

const errors = [
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
];
const object = {};
const values = [];
Observable.of(1, 2).subscribe((value) => values.push(value));
const results = {
  errors: errors.every((Constructor) => {
    const error = new Constructor('message', { cause: object });
    return (
      error instanceof Constructor &&
      error.message === 'message' &&
      error.cause === object
    );
  }),
  namespaces:
    JSON.parse(JSON.stringify({ value: Reflect.get({ value: 42 }, 'value') }))
      .value === 42,
  globals: globalThis === window && self === window,
  regexp: new RegExp('a', 'i').test('A') && RegExp('a').source === 'a',
  observable: values.join(',') === '1,2',
  composite:
    compositeKey(object, 1) === compositeKey(object, 1) &&
    compositeSymbol(object, 1) === compositeSymbol(object, 1),
};
document.body.dataset.audit = JSON.stringify(results);
