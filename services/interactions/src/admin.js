import { fail } from './shared.js';
import { moderate, alias } from './discussion.js';
import { removeMedia } from './media.js';

const settingsKeys = ['registration', 'moderation', 'github', 'qq', 'email', 'maxBytes'];
const pageSize = 20;
const collections = {
  comments: {
    sql: `SELECT c.id,c.resource_id,c.created_at,c.body,c.status,c.pinned,c.parent_id,u.name,r.path,r.title,
            ARRAY(SELECT media_id FROM comment_media WHERE comment_id=c.id) images
          FROM comments c JOIN users u ON u.id=c.user_id JOIN resources r ON r.id=c.resource_id`,
    search: ['body', 'name', 'path', 'title'],
    actions: ['publish', 'hide', 'delete', 'restore', 'pin', 'unpin'],
  },
  users: {
    sql: `SELECT u.id,u.created_at,u.name,u.website,u.role,u.status,e.email,
            (SELECT count(*) FROM sessions WHERE user_id=u.id AND expires_at>now()) devices
          FROM users u LEFT JOIN user_emails e ON e.user_id=u.id`,
    search: ['name', 'email', 'website', 'role'],
    actions: ['ban', 'allow', 'moderator', 'reader', 'logout', 'profile'],
  },
  resources: {
    sql: `SELECT r.id,r.path,r.title,CASE WHEN r.open THEN 'open' ELSE 'closed' END status,
           coalesce(s.views,0) views,coalesce(s.likes,0) likes,coalesce(s.comments,0) comments,
           ARRAY(SELECT path FROM resource_aliases WHERE resource_id=r.id AND path<>r.path) aliases
         FROM resources r LEFT JOIN resource_stats s ON s.resource_id=r.id`,
    search: ['title', 'path'],
    actions: ['open', 'close', 'alias'],
    order: 'path,id',
  },
  media: {
    sql: `SELECT m.id,m.created_at,m.bytes,m.kind,u.name,
           ARRAY(SELECT comment_id FROM comment_media WHERE media_id=m.id) refs,
           CASE WHEN EXISTS(SELECT 1 FROM users WHERE avatar_id=m.id) THEN 'avatar'
                WHEN EXISTS(SELECT 1 FROM comment_media WHERE media_id=m.id) THEN 'linked'
                ELSE 'unused' END status
         FROM media m LEFT JOIN users u ON u.id=m.user_id`,
    search: ['name', 'kind'],
    actions: ['remove'],
  },
  jobs: {
    sql: `SELECT id::text id,created_at,email,subject,attempts,status,next_at FROM notification_jobs`,
    search: ['email', 'subject'],
    actions: ['retry'],
  },
  logs: {
    sql: `SELECT a.id,a.created_at,u.name,a.area,a.action,a.target,a.details,a.area status
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id`,
    search: ['name', 'action', 'target'],
    actions: [],
  },
};

async function audit(ctx, area, action, target = null, details = {}) {
  await ctx.db.query('INSERT INTO audit_logs(actor_id,area,action,target,details) VALUES($1,$2,$3,$4,$5)', [
    ctx.user.id,
    area,
    action,
    target,
    details,
  ]);
}

async function list(ctx, area) {
  const { query, db } = ctx;
  const page = Number(query.get('page') ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) fail(400, '页码无效');
  const { sql, search, order = 'created_at DESC,id DESC' } = collections[area];
  const term = (query.get('q') || '').trim().slice(0, 150);
  const status = query.get('status') || '';
  const match = search.map((field) => `strpos(lower(${field}),lower($1))>0`).join(' OR ');
  const { rows } = await db.query(
    `SELECT * FROM (${sql}) items
    WHERE ($1='' OR id::text=$1 OR ${match}) AND ($2='' OR status=$2)
    ORDER BY ${order} LIMIT $3 OFFSET $4`,
    [term, status, pageSize + 1, (page - 1) * pageSize],
  );
  const result = { items: rows.slice(0, pageSize), more: rows.length > pageSize };
  if (area === 'media')
    result.bytes = (await db.query('SELECT coalesce(sum(bytes),0) bytes FROM media')).rows[0].bytes;
  return result;
}

async function overview({ db }) {
  const totals = (
    await db.query(`SELECT
    (SELECT count(*) FROM users WHERE status<>'deleted') users,
    (SELECT count(*) FROM comments WHERE status='published') comments,
    (SELECT count(*) FROM comments WHERE status='pending') pending,
    (SELECT coalesce(sum(views),0) FROM resource_stats) views`)
  ).rows[0];
  const trend = (
    await db.query(`WITH days AS (
      SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date-n AS day FROM generate_series(0,13) n
    ), counts AS (
      SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,count(*) comments
      FROM comments WHERE status='published' AND created_at>=now()-interval '15 days' GROUP BY 1
    ) SELECT d.day::text AS day,coalesce(s.views,0) views,coalesce(c.comments,0) comments
      FROM days d LEFT JOIN daily_stats s USING(day) LEFT JOIN counts c USING(day) ORDER BY d.day`)
  ).rows;
  const recent = (
    await db.query(`SELECT c.id,c.resource_id,c.created_at,c.body,c.status,u.name,r.path,r.title
    FROM comments c JOIN users u ON c.user_id=u.id JOIN resources r ON c.resource_id=r.id
    ORDER BY c.created_at DESC LIMIT 5`)
  ).rows;
  return { totals, trend, recent };
}

async function saveSettings(ctx) {
  const entries = Object.entries(ctx.body || {});
  if (!entries.length) fail(400, '请选择设置');
  for (const [key, value] of entries) {
    if (!settingsKeys.includes(key)) fail(400, '选项无效');
    if (key === 'maxBytes') {
      if (!Number.isInteger(value) || value < 1 || value > 3145728)
        fail(400, '单图上限应为 1 至 3145728 字节');
    } else if (typeof value !== 'boolean') fail(400, '开关值无效');
  }
  for (const [key, value] of entries) {
    await ctx.db.query(
      `INSERT INTO settings(key,value) VALUES($1,$2::jsonb)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [key, JSON.stringify(value)],
    );
  }
  await audit(ctx, 'settings', 'save', null, ctx.body);
}

async function manageUser(ctx, id, action) {
  const { db, body } = ctx;
  const user = (await db.query('SELECT role,status FROM users WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!user || user.status === 'deleted' || user.role === 'owner') fail(409, '只能管理有效的普通用户或版主');
  if (action === 'profile') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const website = typeof body.website === 'string' ? body.website.trim() : '';
    if (!name || [...name].length > 50) fail(400, '昵称应为 1 至 50 个字符');
    if (
      website &&
      (website.length > 500 ||
        !URL.canParse(website) ||
        !['http:', 'https:'].includes(new URL(website).protocol))
    )
      fail(400, '网站地址无效');
    await db.query('UPDATE users SET name=$2,website=$3 WHERE id=$1', [id, name, website]);
    return;
  }
  if (['moderator', 'reader'].includes(action))
    await db.query('UPDATE users SET role=$2 WHERE id=$1', [id, action]);
  if (['ban', 'allow'].includes(action))
    await db.query('UPDATE users SET status=$2 WHERE id=$1', [id, action === 'ban' ? 'banned' : 'active']);
  if (action !== 'allow') await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
}

async function change(ctx, area) {
  const { db, body } = ctx;
  const { ids, action } = body || {};
  if (!collections[area].actions.includes(action)) fail(400, '操作无效');
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 50 ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) => typeof id !== 'string' || !/^(?:[0-9]+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id),
    )
  )
    fail(400, '请选择 1 至 50 项');
  if (['profile', 'alias'].includes(action) && ids.length !== 1) fail(400, '请单独编辑');
  for (const id of [...ids].sort()) {
    if (area === 'comments') {
      await moderate(ctx, id, action);
      await db.query('INSERT INTO moderation_actions(actor_id,comment_id,action) VALUES($1,$2,$3)', [
        ctx.user.id,
        id,
        action,
      ]);
    }
    if (area === 'users') await manageUser(ctx, id, action);
    if (area === 'resources') {
      if (action === 'alias') await alias(ctx, id, body.path);
      else if (
        !(await db.query('UPDATE resources SET open=$2 WHERE id=$1', [id, action === 'open'])).rowCount
      )
        fail(404, '文章不存在');
    }
    if (area === 'media') await removeMedia(ctx, id);
    if (area === 'jobs') {
      const result = await db.query(
        `UPDATE notification_jobs SET status='pending',attempts=0,next_at=now()
        WHERE id=$1 AND status='failed'`,
        [id],
      );
      if (!result.rowCount) fail(409, '仅可重试失败的邮件');
    }
    await audit(ctx, area, action, id);
  }
}

async function exportPage(ctx) {
  const area = ctx.query.get('area');
  if (!['comments', 'resources'].includes(area)) fail(400, '导出类型无效');
  const after = ctx.query.get('after') || null;
  const sql =
    area === 'comments'
      ? `SELECT id,resource_id,parent_id,user_id,created_at,body,status,pinned FROM comments`
      : collections.resources.sql;
  const { rows } = await ctx.db.query(
    `SELECT * FROM (${sql}) items WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100`,
    [after],
  );
  if (!after) await audit(ctx, area, 'export');
  return { items: rows, next: rows.length === 100 ? rows.at(-1).id : null };
}

export async function admin(ctx) {
  if (!ctx.path.startsWith('/admin/')) return;
  const area = ctx.path.slice(7);
  if (!ctx.user) fail(401, '请登录');
  if (
    ctx.user.status === 'banned' ||
    ctx.user.status === 'deleted' ||
    !(ctx.user.role === 'owner' || (ctx.user.role === 'moderator' && area === 'comments'))
  )
    fail(403, '无管理权限');
  if (ctx.method === 'GET') {
    if (area === 'overview') return overview(ctx);
    if (area === 'settings') return Object.fromEntries(settingsKeys.map((key) => [key, ctx.settings[key]]));
    if (area === 'export') return exportPage(ctx);
    if (Object.hasOwn(collections, area)) return list(ctx, area);
  }
  if (ctx.method === 'POST') {
    if (area === 'settings') await saveSettings(ctx);
    else if (area === 'test-email') {
      await ctx.limit(`test-email:${ctx.user.id}`, 3, 3600);
      const email = (await ctx.db.query('SELECT email FROM user_emails WHERE user_id=$1', [ctx.user.id]))
        .rows[0]?.email;
      if (!email) fail(409, '请先验证博主邮箱');
      await ctx.notify(null, email, 'Robin Blog 测试邮件', '收到此邮件表示 SMTP 投递成功。');
      await audit(ctx, 'settings', 'test-email');
    } else if (Object.hasOwn(collections, area)) await change(ctx, area);
    else return;
    return { ok: true };
  }
}
