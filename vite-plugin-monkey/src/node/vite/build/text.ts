import MagicString from 'magic-string';
import { getProgramImportNodes, staticString } from '../../ast/imports.ts';
import { createInjector } from '../../modules/injector.ts';
import { collectNames } from '../../modules/names.ts';
import { getUpperCaseName } from '../../utils/code.ts';
import { existFile } from '../../utils/files.ts';
import { isStyleRequest } from '../shared/requests.ts';
import type { PluginFactory } from '../types.ts';

/** A literal text export can be linked eagerly without evaluating application code. */
export const textFactory: PluginFactory = () => ({
  name: 'plugin-monkey:text',
  apply: 'build',
  enforce: 'post',
  async transform(code, id) {
    if (!code.includes('import') || !/\?(raw|inline)/.test(code)) return;
    const ast = this.parse(code);
    const candidates = getProgramImportNodes(ast).filter(
      ({ node, value }) =>
        node.type === 'ImportExpression' &&
        !node.options &&
        (value.endsWith('?raw') ||
          (value.endsWith('?inline') && isStyleRequest(value))),
    );
    if (!candidates.length) return;
    const injector = createInjector(collectNames(code, ast).identifiers);
    const result = new MagicString(code);
    for (const { node, value } of candidates) {
      const resolved = await this.resolve(value, id);
      if (!resolved || resolved.external || resolved.id.includes('\0'))
        continue;
      const [file, query] = resolved.id.split('?');
      if (!['raw', 'inline'].includes(query) || !(await existFile(file)))
        continue;
      const { code: source } = await this.load({ id: resolved.id });
      if (!source) continue;
      const { body } = this.parse(source);
      if (body.length !== 1 || body[0].type !== 'ExportDefaultDeclaration')
        continue;
      const text = staticString(body[0].declaration);
      // Asset placeholders can become GM_getResourceURL calls at render time.
      if (text === undefined || /__VITE_(?:PUBLIC_)?ASSET__/.test(text))
        continue;
      const name = injector.use(
        resolved.id,
        '*',
        getUpperCaseName(value) ?? 'text',
      );
      result.update(node.start, node.end, `(async () => ${name})()`);
    }
    if (!result.hasChanged()) return;
    result.prepend(injector.imports());
    return { code: result.toString(), map: result.generateMap() };
  },
});
