import test from 'node:test';
import assert from 'node:assert/strict';
import { discussion, render, canonical } from '../src/discussion.js';

test('资源路径兼容中文和浏览器编码，保留编码过的斜杠', () => {
  assert.equal(canonical('/%E4%B8%AD/a%2fb/'), '/中/a%2Fb/');
  for (const path of ['//other', '/a?b', '/a#c', '/a/../c', 'relative']) {
    assert.throws(() => canonical(path));
  }
});
test('预览保留代码、引用和表情，禁用原生 HTML 和远程图片', () => {
  const html = render(
    '> **你好** 😀\n\n```js\nconst x = 1\n```\n\n<i>hello</i> ![pic](https://example.org/image)',
  );
  assert.match(html, /<blockquote>/);
  assert.match(html, /<strong>你好<\/strong> 😀/);
  assert.match(html, /<pre><code>/);
  assert.doesNotMatch(html, /<(img|i)\b/);
});
test('访客评论在写库前要求登录', async () => {
  await assert.rejects(discussion({ path: '/comments', method: 'POST', body: {} }), /登录/);
});
