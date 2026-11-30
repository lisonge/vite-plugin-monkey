import type { Plugin } from 'vite';
import { installUserPath } from '../../dev/paths.ts';

export const virtualHtmlFactory = (): Plugin => {
  let base = '/';
  return {
    name: 'plugin-monkey:virtualHtml',
    apply: 'serve',
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '/').split('?')[0];
        if (['/', '/index.html', base, base + 'index.html'].includes(url)) {
          const target = new URL(
            base + installUserPath.slice(1),
            `${server.config.server.https ? 'https' : 'http'}://${req.headers.host}`,
          );
          target.searchParams.set('origin', target.origin);
          res.statusCode = 302;
          res.setHeader('location', target.href);
          res.setHeader('cache-control', 'no-cache');
          res.setHeader('access-control-allow-origin', '*');
          return res.end();
        }
        next();
      });
    },
  };
};
