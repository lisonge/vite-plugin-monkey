import { compileModules, chunkModuleId } from './compile.ts';
import { createModuleRegistry } from './runtime.ts';
import { namespaceExpression, namespaceFactory } from './globals.ts';
import { getSafeIdentifier } from '../utils/code.ts';
import { identifierSource, moduleIdentifiers } from './names.ts';
import type { ModuleSource } from './transform.ts';
import type { RuntimeBinding } from './injector.ts';

export async function bundleModules(
  sources: ReadonlyMap<string, ModuleSource>,
  entry: string,
  globals: Readonly<Record<string, string>>,
  aliases: ReadonlyMap<string, string> = new Map(),
  runtime: ReadonlyMap<string, RuntimeBinding> = new Map(),
) {
  const reserved = [
    ...Array.from(sources.values(), (source) =>
      typeof source === 'string'
        ? identifierSource(source)
        : source.names.source,
    ),
    ...Object.values(globals).map(identifierSource),
    ...Array.from(runtime.values(), ({ expression }) =>
      identifierSource(expression),
    ),
  ].join('\n');
  const registry = getSafeIdentifier(moduleIdentifiers.registry, reserved);
  const register = getSafeIdentifier(moduleIdentifiers.register, reserved, [
    registry,
  ]);
  // Runtime functions are already executable. In particular the Worker's
  // bootstrap imports its own URLs and must bypass module transformation.
  const compiled = await compileModules(sources, {
    register,
    strict: false,
    externals: new Set([...Object.keys(globals), ...runtime.keys()]),
    aliases,
  });
  const entryId = chunkModuleId(entry);
  const namespace =
    Object.keys(globals).length > 1
      ? getSafeIdentifier(moduleIdentifiers.namespace, reserved, [
          registry,
          register,
        ])
      : undefined;
  return `(function () {
"use strict";
const ${registry} = (${createModuleRegistry.toString()})();
const ${register} = ${registry}.register;
${namespace ? `const ${namespace} = ${namespaceFactory};` : ''}
${Array.from(
  runtime,
  ([id, { name, expression }]) =>
    `${registry}.set(${JSON.stringify(aliases.get(id) ?? id)}, { ${name}: ${expression} });`,
).join('\n')}
${Object.entries(globals)
  .map(
    ([id, value]) =>
      `${registry}.set(${JSON.stringify(aliases.get(id) ?? id)}, ${namespaceExpression(value, namespace)});`,
  )
  .join('\n')}
${Object.values(compiled).join('\n')}
${registry}.start(${JSON.stringify(aliases.get(entryId) ?? entryId)});
})();`;
}
