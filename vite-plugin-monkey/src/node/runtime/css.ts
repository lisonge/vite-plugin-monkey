import { parseSync } from 'vite';
import type { GmAddStyleType } from '../../client/types/addStyle.ts';
import type { CssInject } from '../config/types.ts';
import { getSafeIdentifier } from '../utils/code.ts';

declare const GM_addStyle: GmAddStyleType | undefined;
export const cssModuleId = 'virtual:monkey-css';

const defaultCssInject = (css: string) => {
  if (typeof GM_addStyle === 'function') {
    GM_addStyle(css);
  } else {
    // see #262
    (document.head || document.documentElement)
      .appendChild(document.createElement('style'))
      .append(css);
  }
};

function parseExpression(source: string) {
  const { program, errors } = parseSync('cssInject.js', `(${source}\n)`, {
    sourceType: 'module',
    preserveParens: false,
  });
  const [statement] = program.body;
  if (
    !errors.length &&
    program.body.length === 1 &&
    statement.type === 'ExpressionStatement'
  )
    return statement.expression;
}

export function resolveCssInject(inject?: CssInject): string {
  if (inject === undefined) return defaultCssInject.toString();
  const message =
    '[plugin-monkey] Invalid cssInject: expected a function or a callable JavaScript expression';
  if (typeof inject !== 'function' && typeof inject !== 'string')
    throw new Error(message);
  const source = inject.toString().trim();
  const expression = parseExpression(source);
  if (!expression && typeof inject === 'function')
    throw new Error(
      '[plugin-monkey] Invalid cssInject function. Method shorthand is unsupported. Use cssInject: (css) => { ... } or a function expression.',
    );
  if (
    !expression ||
    (expression.type === 'Identifier' &&
      ['auto', 'gm', 'dom'].includes(expression.name)) ||
    ![
      'ArrowFunctionExpression',
      'FunctionExpression',
      'Identifier',
      'MemberExpression',
      'ChainExpression',
      'CallExpression',
      'ConditionalExpression',
      'LogicalExpression',
      'SequenceExpression',
    ].includes(expression.type)
  )
    throw new Error(message);
  return source;
}

export function cssRuntimeExpression(
  inject: string,
  resources?: { shared: ReadonlySet<string>; allShared: boolean },
) {
  const loaded = getSafeIdentifier('loaded', inject);
  const id = getSafeIdentifier('id', inject);
  const value = getSafeIdentifier('value', inject);
  const fn = `async (${value}, ${id}) => {
    if (!${value}) return;
    if (${id} !== undefined) {
      if (${loaded}[${id}]) return;
      ${loaded}[${id}] = 1;
    }
    (
      ${inject}
    )(${value});
  }`;
  let body = `return ${fn};`;
  if (resources) {
    const css = getSafeIdentifier('inject', inject);
    const styles = getSafeIdentifier('styles', inject);
    const { shared, allShared } = resources;
    // Only reserve keys when the same loader serves both shared and single-use resources.
    const keys = allShared
      ? ''
      : Array.from(shared, (name) => `, [${JSON.stringify(name)}]: null`).join(
          '',
        );
    body = `const ${css} = ${fn};
    ${shared.size ? `const ${styles} = { __proto__: null${keys} };` : ''}
    ${css}.resource = (read, name) => {
      ${shared.size ? `if (${styles}[name] != null) return ${styles}[name];` : ''}
      const text = read(name);
      ${shared.size ? `${allShared ? '' : `if (name in ${styles}) `}${styles}[name] = text;` : ''}
      ${css}(text);
      return text;
    };
    return ${css};`;
  }
  return `(() => {
  'use strict';
  const ${loaded} = [];
  ${body}
})()`;
}
