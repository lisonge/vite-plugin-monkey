import { parseSync } from 'vite';
import type { CssInject } from '../config/types.ts';
import { createNameAllocator } from '../ast/names.ts';

export const cssModuleId = 'virtual:monkey-css';
export const cssResourceModuleId = 'virtual:monkey-css-resource';

// The document head may not exist at document-start (see #262).
const defaultInjection = `typeof GM_addStyle === 'function'
  ? GM_addStyle(value)
  : (document.head || document.documentElement).appendChild(document.createElement('style')).append(value)`;
export const defaultCssInject = `value => ${defaultInjection}`;

function parseExpression(code: string) {
  const { program, errors } = parseSync('cssInject.js', code, {
    sourceType: 'module',
    preserveParens: false,
    showSemanticErrors: true,
  });
  const [statement] = program.body;
  if (
    !errors.length &&
    program.body.length === 1 &&
    statement.type === 'ExpressionStatement'
  )
    return statement.expression;
}

// Function#toString preserves method syntax. Keep only its parameters and body
// so the generated script can call it without the original object or key.
function serializeMethod(source: string) {
  const code = `({${source}\n})`;
  const object = parseExpression(code);
  if (object?.type !== 'ObjectExpression' || object.properties.length !== 1)
    return;
  const [method] = object.properties;
  if (
    method.type !== 'Property' ||
    !method.method ||
    method.value.type !== 'FunctionExpression' ||
    method.value.generator
  )
    return;
  const { start, end, async } = method.value;
  return (async ? 'async function' : 'function') + code.slice(start, end);
}

export function resolveCssInject(inject?: CssInject): string {
  if (inject === undefined) return defaultCssInject;
  const message =
    '[plugin-monkey] Invalid cssInject: expected a standalone non-generator function or a callable JavaScript expression';
  let source = inject.toString().trim();
  let expression = parseExpression(`(${source}\n)`);
  if (!expression && typeof inject === 'function') {
    const method = serializeMethod(source);
    if (!method) throw new Error(message);
    source = method;
    expression = parseExpression(`(${source}\n)`);
  }
  if (
    !expression ||
    (expression.type === 'FunctionExpression' && expression.generator) ||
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

export interface CssRuntimeOptions {
  inject: string;
  calls?: { local: boolean; ids: boolean; resources: boolean; shared: boolean };
  extracted: boolean;
}

export function cssRuntime({ inject, calls, extracted }: CssRuntimeOptions) {
  const names = createNameAllocator();
  const custom = inject !== defaultCssInject;
  if (custom) names.reserveExpressions([inject]);
  const loaded = names.allocate('loaded');
  const id = names.allocate('id');
  const value = names.allocate('value');
  const css = names.allocate('css');
  const ids = calls?.ids;
  const shared = calls?.shared;
  const cache = ids || shared ? `const ${loaded} = {};` : '';
  const action = custom ? `(${inject}\n)(${value})` : defaultInjection;
  // Preserve the void result even if a custom injector returns a value.
  const fn = ids
    ? `async (${value}, ${id}) => {
        if (!${value} || ${loaded}[${id}]) return;
        if (${id} !== undefined) ${loaded}[${id}] = 1;
        ${action};
      }`
    : `async ${value} => void (${value} && (${action}))`;
  if (!calls?.resources) return { declarations: cache, css: fn };

  // Return the CSS text synchronously, and cache it before invoking user code.
  const cached = `${loaded}[key]`;
  const read = 'GM_getResourceText(name)';
  return {
    declarations: `${cache}\nconst ${css} = ${fn};`,
    css: calls.local || extracted ? css : undefined,
    cssResource: shared
      ? `(name, key = ':' + name) => ${cached} ?? (${css}(${cached} = ${read}), ${cached})`
      : `(name, text = ${read}) => (${css}(text), text)`,
  };
}
