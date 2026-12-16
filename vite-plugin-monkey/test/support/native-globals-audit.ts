import type { TestProject } from './project.ts';

export async function nativeGlobalsAudit(project: TestProject) {
  await project.copy('native-globals-audit');
  await project.linkDependencies(['core-js-pure']);
  return {
    nativeGlobals: {
      names: [
        'Error',
        'EvalError',
        'RangeError',
        'ReferenceError',
        'SyntaxError',
        'TypeError',
        'URIError',
        'RegExp',
        'JSON',
        'Reflect',
        'globalThis',
        'self',
        'Observable',
        'compositeKey',
        'compositeSymbol',
      ],
      source: 'polyfill' as const,
    },
  };
}
