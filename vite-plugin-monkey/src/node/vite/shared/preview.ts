import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizePath, send, type Plugin } from 'vite';
import { walk } from '../../utils/files.ts';
import { fcToHtml, installationTemplate } from '../../runtime/templates.ts';

export const previewFactory = (
  getScriptFile: () => string | undefined,
): Plugin => {
  return {
    name: 'plugin-monkey:preview',
    apply: 'serve',
    configurePreviewServer(server) {
      const { base, root, build, preview } = server.config;
      const distDirPath = path.resolve(root, build.outDir);
      const scriptFile = getScriptFile();
      const scriptPath = scriptFile && path.resolve(distDirPath, scriptFile);
      server.middlewares.use(async (req, res, next) => {
        try {
          const requestPath = (req.url ?? '').split('?')[0];
          const isIndex =
            requestPath === base || requestPath === base + 'index.html';
          // Vite's static middleware uses decodeURI, which leaves %23 and %3F encoded.
          if (!isIndex && !/%23|%3F/.test(requestPath)) return next();
          const urls: string[] = [];
          for await (const pathname of walk(distDirPath)) {
            if (pathname !== scriptPath && !pathname.endsWith('.user.js'))
              continue;
            const fileName = normalizePath(
              path.relative(distDirPath, pathname),
            );
            const url =
              base +
              encodeURI(fileName).replaceAll('#', '%23').replaceAll('?', '%3F');
            if (url === requestPath) {
              const code = await readFile(pathname);
              return send(req, res, code, 'text/javascript; charset=utf-8', {
                headers: preview.headers,
              });
            }
            urls.push(url);
          }
          if (!isIndex) return next();
          if (urls.length === 1) {
            res.statusCode = 302;
            res.setHeader('location', urls[0]);
            res.setHeader('cache-control', 'no-cache');
            res.end();
            return;
          }
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(fcToHtml(installationTemplate, urls));
        } catch (error) {
          next(error);
        }
      });
    },
  };
};
