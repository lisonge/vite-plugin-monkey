import { assetModuleId } from '../assets/resolve.ts';
import { workerRuntimeId } from '../workers/graph.ts';
import {
  workerRuntimeExpression,
  type WorkerRuntimeFeatures,
} from '../workers/runtime.ts';
import {
  cssModuleId,
  cssResourceModuleId,
  cssRuntime,
  type CssRuntimeOptions,
} from './css.ts';
import { resourceUrlExpression } from './resource-url.ts';
import { blobUrlExpression, resourceImporter } from './import-resource.ts';
import type { ModuleAnalysis } from '../modules/transform.ts';
import { namespaceFactory, readDefault } from '../modules/globals.ts';

interface RuntimeOptions {
  cssAssets?: boolean;
  css?: CssRuntimeOptions;
  worker?: WorkerRuntimeFeatures;
}

/** Collect runtime fields and the declarations shared by their initializers. */
export function createRuntimeHelpers(
  analysis: ModuleAnalysis,
  globals: Readonly<Record<string, string>>,
  { cssAssets, css, worker }: RuntimeOptions = {},
) {
  const bindings = new Map<string, string>();
  const fields: string[] = [];
  const locals: string[] = [];
  function field(key: string, expression: string) {
    fields.push(key === expression ? key : `${key}: ${expression}`);
    return `${analysis.runtimeName}.${key}`;
  }
  function bind(id: string, key: string, expression: string) {
    bindings.set(id, field(key, expression));
  }

  let reserved = false;
  function local(hint: string, expression: string) {
    if (!reserved) {
      const expressions = Object.values(globals);
      if (css) expressions.push(css.inject);
      analysis.names.reserveExpressions(expressions);
      reserved = true;
    }
    const name = analysis.names.allocate(hint);
    locals.push(`const ${name} = ${expression};`);
    return name;
  }

  if (css) {
    const style = cssRuntime(css);
    if (style.declarations) locals.push(style.declarations);
    if (style.css) bind(cssModuleId, 'css', style.css);
    if (style.cssResource)
      bind(cssResourceModuleId, 'cssResource', style.cssResource);
  }
  if (analysis.imports.has(assetModuleId) || cssAssets)
    bind(assetModuleId, 'asset', resourceUrlExpression);

  let loader: string | undefined;
  if (worker || analysis.hasResourceImports) {
    const blobUrl = local('blobUrl', blobUrlExpression);
    if (worker)
      bind(
        workerRuntimeId,
        'worker',
        workerRuntimeExpression(worker, blobUrl, local),
      );
    if (analysis.hasResourceImports)
      loader = field(
        'import',
        resourceImporter(blobUrl, local('imports', '{}')),
      );
  }

  return {
    bindings,
    // Arguments are evaluated outside the strict entry body.
    argument(interop?: 'esm' | 'default') {
      const members = [...fields];
      if (interop === 'default') members.push(`default: ${readDefault}`);
      if (interop === 'esm') members.push(`esm: ${namespaceFactory}`);
      return members.length
        ? `(() => {\n'use strict';\n${locals.join('\n')}\nreturn {${members.join(',')}};\n})()`
        : '';
    },
    loader,
  };
}

export type RuntimeHelpers = ReturnType<typeof createRuntimeHelpers>;
