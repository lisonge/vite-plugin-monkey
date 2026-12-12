import { parseSync } from 'vite';
import type { GmAddStyleType } from '../../client/types/addStyle.ts';
import type { CssInject } from '../config/types.ts';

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

export const getCssRuntimeCode = (inject: string): string =>
  `
const s = new Set;
const _css = async (t) => {
  if (s.has(t)) return;
  s.add(t);
  (
    ${inject}
  )(t);
};
`.trimStart();
export const getCssModuleCode = (inject: string) =>
  getCssRuntimeCode(inject) + '\nexport { _css };';
