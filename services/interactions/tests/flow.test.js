import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../database/migrate.js';
import { handler } from '../src/server.js';
import { local } from '../local.js';
import sharp from 'sharp';
import { TOTP } from 'otpauth';
test('HTTP registration, ownership, upload, threads, moderation, aliases, counters and logout', async (t) => {
  process.env.OWNER_BOOTSTRAP = 'true';
  process.env.AUTH_SECRET = randomUUID();
  process.env.OWNER_EMAIL = 'owner@example.org';
  const db = new PGlite();
  t.after(() => db.close());
  await migrate(db);
  await db.exec('set search_path=robin,public');
  const mail = [],
    files = new Map();
  const store = { put: (key, data) => files.set(key, data), get: (key) => files.get(key) };
  const pool = { connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const origin = 'https://blog.example.org';
  const server = local(
    handler({ pool, outside: db, store, send: (job) => mail.push(job), origin, base: origin }),
  );
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  let cookie = '';
  async function api(path, body, method = body ? 'POST' : 'GET', status = 200) {
    const file = Buffer.isBuffer(body);
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method,
      headers: { origin, cookie, 'content-type': file ? 'image/png' : 'application/json' },
      body: file ? body : JSON.stringify(body),
    });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const data = res.headers.get('content-type')?.includes('image')
      ? await res.arrayBuffer()
      : await res.json();
    assert.equal(res.status, status, path + ' ' + JSON.stringify(data));
    return data;
  }
  async function register(email) {
    cookie = '';
    await api('/auth/code', { email, purpose: 'register' });
    const code = mail.at(-1).body.match(/\d{8}/)[0];
    await api('/auth/register', { email, code, name: 'Robin', password: 'abc12' }, 'POST', 400);
    await api('/auth/register', { email, code, name: 'Robin', password: 'abc123' });
    return api('/me');
  }
  assert.equal((await register(process.env.OWNER_EMAIL)).role, 'owner');
  // Closing first-run registration must preserve the existing owner's access.
  process.env.OWNER_BOOTSTRAP = 'false';
  cookie = '';
  await api('/auth/code', { email: process.env.OWNER_EMAIL, purpose: 'register' }, 'POST', 403);
  await api('/auth/login', { email: process.env.OWNER_EMAIL, password: 'abc123' });
  assert.equal((await api('/me')).role, 'owner');
  await api('/admin/overview');
  const owner = cookie;
  const visit = { path: '/a', title: 'A', visit: randomUUID() };
  const r = await api('/resources', visit);
  assert.equal(Number((await api('/resources', visit)).views), 1);
  await api('/admin/resources', { ids: [r.id], action: 'alias', path: '/b' });
  assert.equal((await api('/resources', { ...visit, path: '/b' })).id, r.id);
  cookie = '';
  const first = { email: 'reader@example.org', password: 'abc123', autoRegister: true };
  cookie = owner;
  await api('/admin/settings', { registration: false });
  cookie = '';
  const before = mail.length;
  await api('/auth/login', first, 'POST', 401);
  assert.equal(mail.length, before);
  cookie = owner;
  await api('/admin/settings', { registration: true });
  cookie = '';
  await api('/auth/login', { ...first, autoRegister: false }, 'POST', 401);
  const pendingLogin = await api('/auth/login', first);
  assert.deepEqual(pendingLogin, { verificationRequired: true });
  assert.equal(await api('/me'), null);
  const signupCode = mail.at(-1).body.match(/\d{8}/)[0];
  assert.deepEqual(await api('/auth/login', first), pendingLogin);
  assert.equal(mail.length, before + 1);
  await api('/auth/register', { ...first, code: 'invalid', name: 'Reader' }, 'POST', 401);
  await api('/auth/register', { ...first, code: signupCode, name: 'Reader' });
  assert.equal((await api('/me')).role, 'reader');
  const reader = cookie;
  cookie = '';
  const sent = mail.length;
  assert.deepEqual(await api('/auth/login', { ...first, password: 'incorrect' }), pendingLogin);
  assert.equal(mail.length, sent);
  assert.equal(await api('/me'), null);
  cookie = reader;
  await api('/admin/users', undefined, 'GET', 403);
  const img = await sharp({ create: { width: 3, height: 4, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const media = await api('/media', img);
  const parent = await api('/comments', { resource_id: r.id, body: '**hello**', media: [media.id] });
  await api('/reactions', { comment_id: parent.id, liked: true });
  assert.equal((await api('/reactions', { comment_id: parent.id, liked: true })).likes, 1);
  cookie = owner;
  await api('/comments/' + parent.id, { body: 'edit' }, 'PATCH', 403);
  await api('/comments', { resource_id: r.id, parent_id: parent.id, body: 'reply' });
  await api('/admin/comments', { ids: [parent.id], action: 'delete' });
  await api('/admin/settings', { moderation: true });
  cookie = reader;
  const pending = await api('/comments', { resource_id: r.id, body: '待审' });
  assert.equal(pending.status, 'pending');
  const inbox = await api('/notifications');
  assert.ok(inbox.some((item) => item.subject.includes('回复')));
  await api('/notifications', { id: inbox[0].id });
  assert.ok((await api('/notifications'))[0].read_at);
  cookie = '';
  assert.ok(!(await api('/comments?resource=' + r.id)).items.some((item) => item.id === pending.id));
  cookie = owner;
  await api('/admin/comments', { ids: [pending.id], action: 'publish' });
  assert.equal(Number((await api('/stats?path=/b'))[0].comments), 2);
  await api('/admin/comments', { ids: [pending.id], action: 'hide' });
  cookie = '';
  assert.equal(await api('/me'), null);
  assert.equal((await api('/comments?resource=' + r.id)).items[0].status, 'removed');
  assert.equal((await api('/comments?resource=' + r.id + '&parent=' + parent.id)).items[0].body, 'reply');
  await api('/media/' + media.id, undefined, 'GET', 404);
  assert.equal(Number((await api('/stats?path=/a'))[0].comments), 1);
  cookie = owner;
  const thread = '/comments?resource=' + r.id;
  const reply = (await api(thread + '&parent=' + parent.id)).items[0];
  const leaf = await api('/comments', { resource_id: r.id, parent_id: reply.id, body: 'nested' });
  await api('/comments/' + reply.id, {}, 'DELETE');
  assert.equal((await api(thread)).items[0].replies, true);
  await api('/comments/' + leaf.id, {}, 'DELETE');
  assert.deepEqual((await api(thread)).items, []);
  assert.deepEqual((await api(thread + '&target=' + parent.id)).items, []);
  assert.equal(Number((await api(thread)).total), 0);
  await api('/auth/logout', {});
  const email = 'reader@example.org';
  await db.query('DELETE FROM rate_limits');
  await api('/auth/code', { email, purpose: 'reset' });
  const code = mail.at(-1).body.match(/\d{8}/)[0];
  const password = 'new456';
  await api('/auth/reset', { email, code, password: 'short' }, 'POST', 400);
  await api('/auth/reset', { email, code, password: 'reset6' });
  await api('/auth/login', { email, password: 'reset6' });
  await api('/me/password', { password: 'reset6', next: 'short' }, 'POST', 400);
  await api('/me/password', { password: 'reset6', next: password });
  await api('/auth/login', { email, password });
  const setup = await api('/me/setup', { password });
  const factor = new TOTP({ secret: setup.secret }).generate();
  const { recovery } = await api('/me/enable', { password, factor });
  assert.equal(recovery.length, 8);
  await api('/auth/logout', {});
  await api('/auth/login', { email, password, autoRegister: true }, 'POST', 401);
  await api('/auth/login', { email, password, factor: recovery[0] });
  assert.equal((await api('/me/details')).mfa, true);
  await api('/me/disable', { password, factor: recovery[1] });
  await api('/me/delete', { password });
  assert.equal(await api('/me'), null);
});
