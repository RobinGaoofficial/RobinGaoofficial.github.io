import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { fail } from './shared.js';
export function storageReady() {
  return ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].every(
    (key) => process.env[key],
  );
}
let storage;
export function bucket() {
  if (storage) return storage;
  if (!storageReady()) fail(503, '图片存储尚未配置');
  const client = new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
  const object = (Key) => ({ Bucket: process.env.R2_BUCKET, Key });
  storage = {
    put: (key, Body) =>
      client.send(new PutObjectCommand({ ...object(key), Body, ContentType: 'image/webp' })),
    async get(key) {
      const result = await client.send(new GetObjectCommand(object(key)));
      return Buffer.from(await result.Body.transformToByteArray());
    },
    remove: (key) => client.send(new DeleteObjectCommand(object(key))),
  };
  return storage;
}
export async function processImage(bytes, avatar) {
  try {
    const image = sharp(bytes, { limitInputPixels: 32000000, failOn: 'error' });
    const info = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(info.format) || info.pages > 1) throw Error('format');
    const size = avatar ? 256 : 1600;
    return await image
      .rotate()
      .resize(size, size, { fit: avatar ? 'cover' : 'inside', withoutEnlargement: !avatar })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    fail(415, '请选择有效的静态 JPEG、PNG 或 WebP 图片，最多 3200 万像素');
  }
}
const unused = `NOT EXISTS(SELECT 1 FROM users WHERE avatar_id=m.id) AND NOT EXISTS(SELECT 1 FROM comment_media WHERE media_id=m.id)`;
export async function removeMedia({ db }, id) {
  await db.query('SELECT id FROM media WHERE id=$1 FOR UPDATE', [id]);
  const result = await db.query(
    `WITH removed AS (DELETE FROM media m WHERE id=$1 AND ${unused} RETURNING object_key) INSERT INTO object_deletions(object_key) SELECT object_key FROM removed RETURNING object_key`,
    [id],
  );
  if (!result.rows.length) fail(409, '图片正在使用或已移除');
}
export async function cleanMedia(db, store) {
  await db.query(
    `WITH candidates AS (SELECT id FROM media m WHERE created_at<now()-interval '24 hours'
       AND ${unused} ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED),
     removed AS (DELETE FROM media WHERE id IN (SELECT id FROM candidates) RETURNING object_key)
     INSERT INTO object_deletions(object_key) SELECT object_key FROM removed ON CONFLICT DO NOTHING`,
  );
  for (const { object_key } of (
    await db.query('SELECT object_key FROM object_deletions WHERE due_at<=now() LIMIT 100')
  ).rows) {
    try {
      await (store || bucket()).remove(object_key);
      await db.query('DELETE FROM object_deletions WHERE object_key=$1', [object_key]);
    } catch {
      await db.query("UPDATE object_deletions SET due_at=now()+interval '1 hour' WHERE object_key=$1", [
        object_key,
      ]);
    }
  }
}
export async function media(ctx) {
  const { method, path, user, db, body, settings } = ctx;
  if (method === 'POST' && path === '/media') {
    if (!user) fail(401, '请先登录');
    await ctx.limit('upload:' + user.id, 30, 3600);
    if (!Buffer.isBuffer(body) || body.length > Math.min(settings.maxBytes, 3145728))
      fail(413, '图片超过上传限制');
    const avatar = ctx.query.get('avatar') === '1',
      bytes = await processImage(body, avatar);
    const key = `robin/${randomUUID()}.webp`;
    await db.query('SELECT pg_advisory_xact_lock(742020)');
    const used = Number((await db.query('SELECT coalesce(sum(bytes),0) AS used FROM media')).rows[0].used);
    if (used + bytes.length > Number(process.env.MEDIA_QUOTA_BYTES || 10000000000)) fail(413, '存储空间不足');
    const row = (
      await db.query('INSERT INTO media(user_id,kind,bytes,object_key) VALUES($1,$2,$3,$4) RETURNING id', [
        user.id,
        avatar ? 'avatar' : 'image',
        bytes.length,
        key,
      ])
    ).rows[0];
    // Reserve cleanup independently so an interrupted upload cannot leave a permanent orphan.
    await ctx.outside.query(
      "INSERT INTO object_deletions(object_key,due_at) VALUES($1,now()+interval '1 day')",
      [key],
    );
    await (ctx.store || bucket()).put(key, bytes);
    await db.query('DELETE FROM object_deletions WHERE object_key=$1', [key]);
    return row;
  }
  if (method === 'GET' && path.startsWith('/media/')) {
    const row = (
      await db.query(
        `SELECT object_key FROM media m WHERE id=$1 AND (user_id=$2 OR $3 OR EXISTS(SELECT 1 FROM users WHERE avatar_id=m.id AND status='active') OR EXISTS(SELECT 1 FROM comment_media cm JOIN comments c ON c.id=cm.comment_id WHERE cm.media_id=m.id AND c.status='published'))`,
        [path.slice(7), user?.id || null, ['moderator', 'owner'].includes(user?.role)],
      )
    ).rows[0];
    if (!row) fail(404, '图片不可用');
    return (ctx.store || bucket()).get(row.object_key);
  }
}
