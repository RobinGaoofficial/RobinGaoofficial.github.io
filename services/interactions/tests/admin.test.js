import test from 'node:test';
import assert from 'node:assert/strict';
import { admin } from '../src/admin.js';

const calls = [];
const db = {
  async query(sql, params) {
    calls.push({ sql, params });
    return { rows: [], rowCount: 0 };
  },
};
const id = 'f408368c-7afc-4221-b29b-98753005219b';
function request(role, page, body, search = '') {
  return admin({
    user: role && { id, role, status: 'active' },
    path: `/admin/${page}`,
    db,
    query: new URLSearchParams(search),
    method: body ? 'POST' : 'GET',
    body,
  });
}

test('admin enforces scope on reads and writes before querying', async () => {
  calls.length = 0;
  for (const role of [null, 'reader', 'moderator']) {
    await assert.rejects(request(role, 'users'));
    await assert.rejects(request(role, 'settings', { registration: false }));
    await assert.rejects(request(role, 'export'));
  }
  await assert.rejects(request('reader', 'comments'));
  assert.equal(calls.length, 0);
  await request('moderator', 'comments', undefined, 'q=测试');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].params.includes('测试'));
});

test('reject invalid settings, accidental empty or oversized batches and invalid pages', async () => {
  calls.length = 0;
  for (const patch of [{ owner: true }, { email: 'false' }, { maxBytes: 3145729 }, { maxBytes: 0 }, {}]) {
    await assert.rejects(request('owner', 'settings', patch));
  }
  for (const ids of [[], [id, id], Array(51).fill(id)]) {
    await assert.rejects(request('owner', 'users', { action: 'ban', ids }));
  }
  await assert.rejects(request('owner', 'comments', undefined, 'page=-1'));
  assert.equal(calls.length, 0);
});

test('settings updates write only selected keys and audit actor', async () => {
  calls.length = 0;
  await request('owner', 'settings', { registration: false });
  assert.ok(calls.some(({ sql, params }) => /into settings/i.test(sql) && params.includes('registration')));
  assert.ok(calls.some(({ sql, params }) => /into audit_logs/i.test(sql) && params.includes(id)));
});
