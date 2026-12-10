// Explicit integration command. All data and the backup live in a disposable local container.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import { migrate } from '../database/migrate.js';
import { discussion } from '../src/discussion.js';
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const password = randomUUID();
const container = execFileSync(
  'docker',
  ['run', '--rm', '-d', '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD', 'postgres:17-alpine'],
  { env: { ...process.env, POSTGRES_PASSWORD: password }, encoding: 'utf8' },
).trim();
let pool;
try {
  const port = Number(docker('port', container, '5432/tcp').split(':').at(-1));
  pool = new pg.Pool({ host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres', max: 12 });
  for (let i = 0; i < 60; i++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (error) {
      if (i === 59) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const db = await pool.connect();
  try {
    await migrate(db);
    await migrate(db);
  } finally {
    db.release();
  }
  const user = (await pool.query("INSERT INTO robin.users(name) VALUES('test') RETURNING id,role")).rows[0];
  async function request(path, body) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SET LOCAL search_path=robin,public');
      const result = await discussion({
        db,
        user,
        method: 'POST',
        path,
        body,
        settings: {},
        origin: 'https://example.org',
        limit: async () => {},
        notify: async () => {},
      });
      await db.query('COMMIT');
      return result;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  }
  const visit = { path: '/parallel', title: 'Parallel', visit: randomUUID() };
  const batch = (fn) => Promise.all(Array.from({ length: 24 }, (_, i) => fn(i)));
  const resources = await batch(() => request('/resources', visit));
  const resource_id = resources[0].id;
  assert.ok(resources.every((r) => r.id === resource_id));
  await batch(() => request('/reactions', { resource_id, liked: true }));
  await batch((i) => request('/comments', { resource_id, body: String(i) }));
  const counts = async (db) =>
    (await db.query('SELECT views::int,likes::int,comments::int FROM robin.resource_stats')).rows;
  assert.deepEqual(await counts(pool), [{ views: 1, likes: 1, comments: 24 }]);
  await batch(() => request('/reactions', { resource_id, liked: false }));
  assert.deepEqual(await counts(pool), [{ views: 1, likes: 0, comments: 24 }]);
  const run = (...args) => docker('exec', container, ...args);
  run('pg_dump', '-U', 'postgres', '-Fc', '-n', 'robin', '-f', '/tmp/robin.dump', 'postgres');
  run('createdb', '-U', 'postgres', 'restored');
  run('pg_restore', '-U', 'postgres', '--exit-on-error', '-d', 'restored', '/tmp/robin.dump');
  const restored = new pg.Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: 'restored',
  });
  await restored.connect();
  try {
    assert.deepEqual(await counts(restored), await counts(pool));
    assert.equal((await restored.query('SELECT count(*)::int n FROM robin.comments')).rows[0].n, 24);
  } finally {
    await restored.end();
  }
  console.log('PostgreSQL concurrency and pg_dump/pg_restore passed');
} finally {
  await pool?.end();
  docker('stop', container);
}
