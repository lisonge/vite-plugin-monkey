import { requestQuery, isStyleRequest } from '../shared/requests.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { TokenString, TokenURL } from '@csstools/css-tokenizer';
import MagicString from 'magic-string';
import { lookup } from 'mrmime';
import {
  isFileLoadingAllowed,
  normalizePath,
  type Plugin,
  type ResolvedConfig,
} from 'vite';
import { existFile } from '../../utils/files.ts';

// Normal user transforms run after Vite compiles CSS and before it wraps CSS as JS.
export const fixCssUrlFactory = (): Plugin => {
  let config: ResolvedConfig;
  return {
    name: 'plugin-monkey:fixCssUrl',
    apply: 'serve',
    configResolved(value) {
      config = value;
    },
    async transform(code, id) {
      if (!isStyleRequest(id)) return;
      const query = requestQuery(id);
      if (query.has('raw') || query.has('url')) return;
      if (!/url\((?!\s*['"]?data:)/i.test(code)) return;

      const { tokenizer, TokenType } = await import('@csstools/css-tokenizer');
      const tokens = tokenizer({ css: code });
      const ms = new MagicString(code);
      const tasks: Promise<void>[] = [];

      const inline = async (token: TokenURL | TokenString) => {
        let url = token[4].value;
        if (config.server.origin && url.startsWith(config.server.origin + '/'))
          url = url.slice(config.server.origin.length);
        if (!url.startsWith('/') || url.startsWith('//')) return;
        if (!url.startsWith(config.base)) return;
        url = '/' + url.slice(config.base.length);
        const hashIndex = url.indexOf('#');
        const fragment = hashIndex < 0 ? '' : url.slice(hashIndex);
        const pathname = decodeURIComponent(url.split(/[?#]/)[0]);
        const publicFile =
          config.publicDir && path.join(config.publicDir, pathname.slice(1));
        let file: string;
        if (publicFile && (await existFile(publicFile))) file = publicFile;
        else {
          file = normalizePath(
            pathname.startsWith('/@fs/')
              ? path.resolve('/', pathname.slice(5))
              : path.join(config.root, pathname.slice(1)),
          );
          if (!isFileLoadingAllowed(config, file))
            throw new Error(
              '[plugin-monkey] CSS resource is outside Vite server.fs.allow: ' +
                file,
            );
        }
        const bytes = await fs.readFile(file);
        this.addWatchFile(file);
        const data = `data:${lookup(file) ?? 'application/octet-stream'};base64,${bytes.toString('base64')}${fragment}`;
        const value = JSON.stringify(data);
        ms.update(
          token[2],
          token[3] + 1,
          token[0] === TokenType.URL ? `url(${value})` : value,
        );
      };

      let inAtRulePrelude = false;
      while (!tokens.endOfFile()) {
        const token = tokens.nextToken();
        if (token[0] === TokenType.AtKeyword) inAtRulePrelude = true;
        if (
          token[0] === TokenType.OpenCurly ||
          token[0] === TokenType.Semicolon
        )
          inAtRulePrelude = false;
        if (inAtRulePrelude) continue;

        // Unquoted URLs are a single token. Quoted URLs start with a function.
        if (token[0] === TokenType.URL) {
          tasks.push(inline(token));
        } else if (
          token[0] === TokenType.Function &&
          token[4].value.toLowerCase() === 'url'
        ) {
          let arg = tokens.nextToken();
          while (arg[0] === TokenType.Whitespace) arg = tokens.nextToken();
          if (arg[0] === TokenType.String) tasks.push(inline(arg));
        }
      }

      if (!tasks.length) return;
      await Promise.all(tasks);
      const css = ms.toString();
      if (css === code) return;
      return {
        code: css,
        map: ms.generateMap({ hires: true, source: id, includeContent: true }),
      };
    },
  };
};
