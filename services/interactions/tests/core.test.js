import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import sharp from 'sharp';
import { migrate } from '../database/migrate.js';
import { processImage, cleanMedia } from '../src/media.js';
import { enqueue, deliver } from '../src/mail.js';
test('fresh database, repeat migration, retry and discard delivered mail body', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await migrate(db);
  await migrate(db);
  await db.exec('set search_path=robin,public');
  await enqueue({ db, settings: { email: true } }, null, 'test@example.org', 'test', 'body');
  await deliver(
    db,
    async () => {
      throw Error('offline');
    },
    1,
  );
  assert.equal((await db.query('select attempts from notification_jobs')).rows[0].attempts, 1);
  await db.query('update notification_jobs set next_at=now()');
  await deliver(db, async (job) => assert.equal(job.body, 'body'), 1);
  assert.deepEqual((await db.query('select status,body from notification_jobs')).rows, [
    { status: 'sent', body: '' },
  ]);
});
test('image limits, orientation metadata removal and square avatars', async () => {
  const image = await sharp({ create: { width: 2000, height: 900, channels: 3, background: 'white' } })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const info = await sharp(await processImage(image, false)).metadata();
  assert.equal(info.width, 1600);
  assert.equal(info.format, 'webp');
  assert.equal(info.exif, undefined);
  assert.equal((await sharp(await processImage(image, true)).metadata()).height, 256);
  await assert.rejects(processImage(Buffer.from('text'), false), { status: 415 });
});
test('restore an isolated snapshot and roll back a failed transaction', async (t) => {
  const source = new PGlite();
  t.after(() => source.close());
  await migrate(source);
  await source.query("insert into robin.users(name) values ('before')");
  const restored = new PGlite({ loadDataDir: await source.dumpDataDir() });
  t.after(() => restored.close());
  await migrate(restored);
  await restored.exec("begin;update robin.users set name='after';rollback");
  assert.deepEqual((await restored.query('select name from robin.users')).rows, [{ name: 'before' }]);
});

test('cleanup keeps attached and recent images, retries interrupted object deletion', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await migrate(db);
  await db.exec(`SET search_path=robin,public;
    INSERT INTO users(name) VALUES ('reader');
    INSERT INTO media(user_id,kind,bytes,object_key,created_at)
      SELECT id,'avatar',100,'attached',now()-interval '2 days' FROM users;
    UPDATE users SET avatar_id=(SELECT id FROM media);
    INSERT INTO media(user_id,kind,bytes,object_key,created_at)
      SELECT id,'image',100,'unused',now()-interval '2 days' FROM users;
    INSERT INTO media(user_id,kind,bytes,object_key) SELECT id,'image',100,'recent' FROM users;`);
  await cleanMedia(db, {
    remove: async () => {
      throw Error('temporary storage outage');
    },
  });
  assert.deepEqual((await db.query('SELECT object_key FROM media ORDER BY object_key')).rows, [
    { object_key: 'attached' },
    { object_key: 'recent' },
  ]);
  await db.query('UPDATE object_deletions SET due_at=now()');
  const removed = [];
  await cleanMedia(db, { remove: async (key) => removed.push(key) });
  assert.deepEqual(removed, ['unused']);
});
