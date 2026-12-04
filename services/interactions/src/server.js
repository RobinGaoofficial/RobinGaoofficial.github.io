import pg from 'pg';
import { createHash } from 'node:crypto';
import { auth, currentUser, providerEnabled } from './auth.js';
import { discussion } from './discussion.js';
import { admin } from './admin.js';
import { media, storageReady, cleanMedia } from './media.js';
import { enqueue, deliver } from './mail.js';
import { fail } from './shared.js';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const defaults = {
  registration: true,
  moderation: false,
  github: false,
  qq: false,
  email: true,
  maxBytes: 3145728,
};
async function read(req, upload) {
  if (['GET', 'HEAD'].includes(req.method)) return {};
  const limit = upload ? 3145728 : 65536;
  if (req.readableEnded && req.body !== undefined) {
    const parsed = req.body;
    if (Buffer.isBuffer(parsed)) {
      if (parsed.length > limit) fail(413, '请求过大');
      if (upload) return parsed;
    }
    if (
      !upload &&
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Buffer.byteLength(JSON.stringify(parsed)) <= limit
    )
      return parsed;
    fail(400, '请求格式错误');
  }
  const parts = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) fail(413, '请求过大');
    parts.push(chunk);
  }
  const bytes = Buffer.concat(parts);
  if (upload) return bytes;
  if (!bytes.length) return {};
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '需要 JSON');
  try {
    const body = JSON.parse(bytes);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  fail(400, '请求格式错误');
}
async function throttle(db, key, max, seconds) {
  const result = await db.query(
    `INSERT INTO rate_limits AS r VALUES($1,1,now()+$2*interval '1 second')
 ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN r.expires_at<=now() THEN 1 ELSE r.hits+1 END,
 expires_at=greatest(r.expires_at,CASE WHEN r.expires_at<=now() THEN excluded.expires_at ELSE r.expires_at END) RETURNING hits`,
    [hash(key), seconds],
  );
  if (result.rows[0].hits > max) fail(429, '操作频繁，请稍后重试');
}
async function maintenance(db) {
  for (const table of ['sessions', 'verification_tokens', 'rate_limits', 'notification_jobs'])
    await db.query('DELETE FROM ' + table + ' WHERE expires_at<=now()');
  await db.query("DELETE FROM resource_visits WHERE created_at<now()-interval '90 days'");
  await cleanMedia(db);
  await deliver(db, undefined, 30);
}
async function route(ctx) {
  const { path, method, settings } = ctx;
  if (method === 'GET' && path === '/config')
    return {
      blog: ctx.origin,
      registration: settings.registration,
      github: providerEnabled('github', settings),
      qq: providerEnabled('qq', settings),
      media: !!ctx.store || storageReady(),
      maxBytes: settings.maxBytes,
    };
  if (method === 'GET' && path === '/me') return ctx.user;
  for (const handle of [auth, discussion, media, admin]) {
    const value = await handle(ctx);
    if (value !== undefined) return value;
  }
  fail(404, '接口不存在');
}
export function handler({
  pool,
  outside,
  store,
  send,
  origin = process.env.BLOG_ORIGIN,
  base = process.env.SERVICE_ORIGIN,
}) {
  return async (req, res) => {
    let db;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      if (!origin || !base) fail(503, '请配置站点域名');
      const url = new URL(req.url, base),
        method = req.method;
      const path =
        url.pathname === '/api/handler'
          ? '/' + url.searchParams.get('route')
          : url.pathname.replace(/^\/api\/v1(?=\/)/, '');
      const source = req.headers.origin;
      if (source && ![origin, base].includes(source)) fail(403, '请求来源无效');
      if (source) {
        res.setHeader('Access-Control-Allow-Origin', source);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      }
      if (method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE');
        res.writeHead(204);
        return res.end();
      }
      if (path === '/maintenance' && method === 'GET') {
        if (!process.env.CRON_SECRET || req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET)
          fail(403, '无权限');
        await maintenance(outside);
        return res.end('{}');
      }
      if (method !== 'GET' && !source) fail(403, '缺少来源');
      const body = await read(req, path === '/media');
      const ip = process.env.VERCEL
        ? req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip']
        : req.socket.remoteAddress;
      const cookies = [],
        jobs = [];
      const ctx = {
        req,
        res,
        path,
        method,
        body,
        query: url.searchParams,
        origin,
        base,
        outside,
        store,
        jobs,
        requireTransport: !send,
        cookie: (name) =>
          req.headers.cookie
            ?.split(/;\s*/)
            .find((item) => item.startsWith(name + '='))
            ?.slice(name.length + 1),
        setCookie: (name, value, age) =>
          cookies.push(
            name +
              '=' +
              value +
              '; Path=/; HttpOnly; Secure; SameSite=Lax' +
              (age == null ? '' : '; Max-Age=' + age),
          ),
        limit: (key, max, seconds) =>
          throttle(outside, /^(email|mail):/.test(key) ? key : ip + ':' + key, max, seconds),
        notify: (...args) => enqueue(ctx, ...args),
      };
      if (path.startsWith('/auth/') || path.startsWith('/me/')) await ctx.limit('account', 60, 300);
      db = await pool.connect();
      ctx.db = db;
      await db.query('BEGIN');
      await db.query('SET LOCAL search_path=robin,public');
      ctx.settings = {
        ...defaults,
        ...Object.fromEntries(
          (await db.query('SELECT key,value FROM settings')).rows.map((r) => [r.key, r.value]),
        ),
      };
      ctx.user = await currentUser(ctx);
      const result = await route(ctx);
      await db.query('COMMIT');
      db.release();
      db = null;
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      const work = async () => {
        if (jobs.length) await Promise.all(jobs.slice(0, 3).map((id) => deliver(outside, send, 1, id)));
        else if (method !== 'GET') await deliver(outside, send, 1);
      };
      // Finish the first delivery attempt before Vercel can freeze the function.
      // A failed attempt stays in the outbox for a subsequent request or cron.
      await work().catch(() => console.warn('Mail worker deferred'));
      if (result?.redirect) {
        res.writeHead(303, { Location: result.redirect });
        return res.end();
      }
      const image = Buffer.isBuffer(result);
      res.setHeader('Content-Type', image ? 'image/webp' : 'application/json; charset=utf-8');
      res.end(image ? result : JSON.stringify(result));
    } catch (error) {
      if (db) {
        try {
          await db.query('ROLLBACK');
          db.release();
        } catch {
          db.release(true);
        }
      }
      const status =
        Number.isInteger(error.status) && error.status >= 400 && error.status < 600
          ? error.status
          : { 23505: 409, 23503: 409, 23514: 400, '22P02': 400 }[error.code] || 500;
      if (status === 500) console.error('Interaction request failed', error.code || error.name);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error:
            error.status === status ? error.message : status === 500 ? '服务暂时不可用' : '数据无效或已变更',
        }),
      );
    }
  };
}
export function production() {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL required');
  const options = {
    connectionString: process.env.DATABASE_URL,
    max: 3,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 6000,
  };
  const pool = new pg.Pool(options),
    workers = new pg.Pool(options);
  // Set the schema per transaction, including when Neon uses transaction pooling.
  const outside = {
    async query(sql, args) {
      const db = await workers.connect();
      try {
        await db.query('BEGIN');
        await db.query('SET LOCAL search_path=robin,public');
        const result = await db.query(sql, args);
        await db.query('COMMIT');
        return result;
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      } finally {
        db.release();
      }
    },
  };
  return handler({ pool, outside });
}
