// Local UI fixture only. Never deploy this server or its temporary counters.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { renderPost } = require('./render-interactions.cjs');
const root = path.resolve(__dirname, '..');
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4174');
  res.setHeader('Cache-Control', 'no-store');
  if (url.pathname.startsWith('/posts/')) {
    const serverURL = url.searchParams.has('disabled') ? '' : url.searchParams.has('offline') ? 'http://127.0.0.1:4174' : 'http://127.0.0.1:3100';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(await renderPost({ serverURL, content: '<p>把学习中的发现和生活里的思考记录下来，也期待听见你的声音。</p><p>喜欢一篇文章，可以点个赞；有新的想法，欢迎在文末留下评论。</p><p><small>本地界面预览 · 请连接独立测试数据库。</small></p>' }));
    return;
  }
  if (!url.pathname.startsWith('/assets/')) { res.writeHead(404).end(); return; }
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(path.join(root, 'assets') + path.sep)) { res.writeHead(403).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  } catch (_) { res.writeHead(404).end(); }
});
server.listen(4174, '127.0.0.1', () => console.log('Local UI preview: http://127.0.0.1:4174/posts/interaction-preview.html'));
