const test = require('node:test');
const assert = require('node:assert/strict');
const { articleIdentity, shareArticle } = require('../assets/js/interactions.js');


test('article links share one counter across domains, queries, hashes and Chinese URL encoding', () => {
  const a = articleIdentity('https://blog.gaobinbin.dev/posts/随笔.html?source=share#comments');
  const b = articleIdentity('https://robingaoofficial.github.io/posts/%E9%9A%8F%E7%AC%94.html');
  assert.equal(a.path, '/posts/随笔.html');
  assert.equal(a.path, b.path);
  assert.equal(a.url, 'https://blog.gaobinbin.dev/posts/%E9%9A%8F%E7%AC%94.html');
  assert.notEqual(articleIdentity('https://blog.gaobinbin.dev/posts/a%2Fb.html').path, '/posts/a/b.html');
});

test('sharing uses the native sheet, cancellation does not copy, unsupported sharing copies', async () => {
  const data = { title: '随笔', url: 'https://blog.gaobinbin.dev/posts/8.html' };
  let received;
  assert.equal(await shareArticle(data, { share: async value => { received = value; } }), 'shared');
  assert.deepEqual(received, data);
  assert.equal(await shareArticle(data, { share: async () => { throw Object.assign(new Error(), { name: 'AbortError' }); }, clipboard: { writeText: () => assert.fail('cancel must not copy') } }), 'cancelled');
  assert.equal(await shareArticle(data, { clipboard: { writeText: async value => { received = value; } } }), 'copied');
  assert.equal(received, data.url);
  assert.equal(await shareArticle(data, {}), 'manual');
  let nativeCalls = 0;
  const desktop = { share: () => { nativeCalls++; }, clipboard: {writeText: async url => {received=url;}} };
  assert.equal(await shareArticle(data, desktop, false), 'copied');
  assert.equal(received, data.url);
  desktop.clipboard.writeText = async () => { throw Error('denied'); };
  assert.equal(await shareArticle(data, desktop, false), 'manual');
  assert.equal(nativeCalls, 0);
});
