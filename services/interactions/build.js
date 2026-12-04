import { readFile } from 'node:fs/promises';
import './src/server.js';
const spec = JSON.parse(await readFile(new URL('./public/openapi.json', import.meta.url)));
if (!spec.paths['/comments']) throw Error('Missing API contract');
await Promise.all(
  [
    'admin/index.html',
    'admin/admin.js',
    'admin/admin.css',
    'discussion.js',
    'discussion.css',
    'common.css',
    'account.js',
    'client.js',
    'ui.js',
  ].map((file) => readFile(new URL('./public/' + file, import.meta.url))),
);
