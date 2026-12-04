import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { production } from './src/server.js';
export function local(api) {
  return createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/v1/')) return api(req, res);
    const file = path === '/admin/' ? 'admin/index.html' : path.slice(1);
    if (!/^(admin\/)?[a-z-]+\.(html|js|css|json)$/.test(file)) {
      res.writeHead(404);
      return res.end();
    }
    try {
      const content = await readFile(new URL('./public/' + file, import.meta.url));
      res.setHeader(
        'Content-Type',
        {
          html: 'text/html; charset=utf-8',
          js: 'text/javascript',
          css: 'text/css',
          json: 'application/json',
        }[file.split('.').at(-1)],
      );
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
}
if (import.meta.main) local(production()).listen(Number(process.env.PORT || 3100), '127.0.0.1');
