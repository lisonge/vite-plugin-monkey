import path from 'node:path';
import {
  analyzeModule,
  transformModule,
  type ModuleSource,
} from './transform.ts';
import {
  isNativeImport,
  isResourceImport,
  resourceImportData,
} from '../dependencies/import-resource-id.ts';

/** Registry IDs are output-root relative; virtual modules retain their scheme. */
export const chunkModuleId = (name: string) =>
  name.startsWith('virtual:') ? name : './' + path.posix.normalize(name);

interface CompileOptions {
  register: string;
  externals?: ReadonlySet<string>;
  aliases?: ReadonlyMap<string, string>;
  /** Standalone Worker scripts need a directive; bundled factories inherit it. */
  strict?: boolean;
}

/** Adapt Vite's emitted chunks to a closed registry with separate linking/execution. */
export async function compileModules(
  modules: ReadonlyMap<string, ModuleSource>,
  { register, externals = new Set(), aliases, strict = true }: CompileOptions,
) {
  const output: Record<string, string> = {};
  const registryId = (id: string) => aliases?.get(id) ?? id;
  for (const [filename, code] of modules) {
    const resolve = (specifier: string) => {
      if (isNativeImport(specifier) || externals.has(specifier))
        return specifier;
      if (modules.has(specifier)) return chunkModuleId(specifier);
      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(filename), specifier),
      );
      if (!specifier.startsWith('.') || !modules.has(target))
        throw new Error(`Unresolved module: ${specifier} from ${filename}`);
      return chunkModuleId(target);
    };
    const transformed = await transformModule(
      typeof code === 'string' ? analyzeModule(code, filename) : code,
      filename,
      true,
      (specifier) => aliases?.get(resolve(specifier)),
    );
    const result = transformed.code;
    const dependencies: string[] = [];
    const dependencyCode: string[] = [];
    const prelude: string[] = [];
    for (const {
      specifier,
      argument,
      statement,
      bound,
    } of transformed.imports) {
      const target = registryId(resolve(specifier));
      let index = dependencies.indexOf(target);
      if (index < 0) {
        index = dependencies.push(target) - 1;
        const id = JSON.stringify(
          isResourceImport(target)
            ? 'import:' + resourceImportData(target)[0]
            : target,
        );
        dependencyCode.push(
          isNativeImport(specifier)
            ? `{ id: ${id}, load: () => import(${JSON.stringify(target)}) }`
            : id,
        );
      }
      if (bound) result.update(argument.start, argument.end, String(index));
      else result.remove(statement.start, statement.end);
    }
    for (const { specifier, argument } of transformed.dynamicImports)
      result.update(
        argument.start,
        argument.end,
        JSON.stringify(registryId(resolve(specifier))),
      );
    for (const statement of transformed.linking) {
      prelude.push(result.slice(statement.start, statement.end));
      result.remove(statement.start, statement.end);
    }
    const id = registryId(chunkModuleId(filename));
    output[filename] =
      `${strict ? '"use strict";\n' : ''}${register}(${JSON.stringify(id)}, [${dependencyCode.join(',')}], ${transformed.asynchronous ? 'async ' : ''}function*(${transformed.parameters.length ? `{ ${transformed.parameters.join(', ')} }` : ''}) {
${prelude.join('\n')}
yield;
${result.toString()}
});`;
  }
  return output;
}
