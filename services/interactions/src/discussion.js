import { randomUUID } from 'node:crypto';
import MarkdownIt from 'markdown-it';
import sanitize from 'sanitize-html';
import { fail } from './shared.js';

const markdown = new MarkdownIt({ html: false, breaks: true }).disable('image');
export function render(text) {
  return sanitize(markdown.render(text), {
    allowedTags: [
      'p',
      'br',
      'blockquote',
      'code',
      'pre',
      'strong',
      'em',
      's',
      'ul',
      'ol',
      'li',
      'a',
      'hr',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
    ],
    allowedAttributes: { a: ['href', 'rel', 'title'] },
    allowedSchemes: ['https', 'http'],
    allowProtocolRelative: false,
    transformTags: { a: sanitize.simpleTransform('a', { rel: 'nofollow ugc noopener noreferrer' }) },
  });
}
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
function id(value) {
  if (typeof value !== 'string' || !uuid.test(value)) fail(400, '无效编号');
  return value;
}
export function canonical(value) {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[?#\\\x00-\x1f]/.test(value))
    fail(400, '文章路径无效');
  let path;
  try {
    path = decodeURI(value).normalize('NFC');
  } catch {
    fail(400, '文章路径编码无效');
  }
  if (Buffer.byteLength(path) > 1800 || /(?:^|\/)\.{1,2}(?:\/|$)|[\\\x00-\x1f]/.test(path))
    fail(400, '文章路径无效');
  return path.replace(/%[\da-f]{2}/gi, (escape) => escape.toUpperCase()).replace(/%(?![\da-f]{2})/gi, '%25');
}
async function one(db, sql, params = []) {
  return (await db.query(sql, params)).rows[0];
}
function login(ctx) {
  if (!ctx.user) fail(401, '请先登录');
  return ctx.user;
}
function moderator(user) {
  return ['moderator', 'owner'].includes(user?.role);
}
async function reserve(db, path) {
  // Serialize first visits and path changes even when the alias does not yet exist.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [path]);
  return one(db, 'SELECT resource_id FROM resource_aliases WHERE path=$1', [path]);
}
export async function alias(ctx, resourceId, value) {
  if (ctx.user?.role !== 'owner') fail(403, '需要博主权限');
  const path = canonical(value);
  const found = await reserve(ctx.db, path);
  if (found && found.resource_id !== resourceId) fail(409, '路径已被其他文章使用');
  const resource = await one(ctx.db, 'UPDATE resources SET path=$1 WHERE id=$2 RETURNING *', [
    path,
    id(resourceId),
  ]);
  if (!resource) fail(404, '文章不存在');
  if (!found)
    await ctx.db.query('INSERT INTO resource_aliases(path,resource_id) VALUES($1,$2)', [path, resourceId]);
  return resource;
}
function actor(ctx, create = false) {
  if (ctx.user) return `user:${ctx.user.id}`;
  let visitor = ctx.cookie('robin_visitor');
  if (!uuid.test(visitor)) {
    if (!create) return null;
    visitor = randomUUID();
    ctx.setCookie('robin_visitor', visitor, 31536000);
  }
  return `visitor:${visitor}`;
}
async function visit(ctx) {
  const { db, body } = ctx;
  const path = canonical(body.path);
  if (typeof body.title !== 'string' || body.title.length > 500) fail(400, '文章标题无效');
  await ctx.limit('views', 180, 60);
  let resourceId = (await reserve(db, path))?.resource_id;
  if (!resourceId) {
    resourceId = (
      await one(db, 'INSERT INTO resources(path,title) VALUES($1,$2) RETURNING id', [path, body.title])
    ).id;
    await db.query('INSERT INTO resource_aliases(path,resource_id) VALUES($1,$2)', [path, resourceId]);
    await db.query('INSERT INTO resource_stats(resource_id) VALUES($1)', [resourceId]);
  }
  const viewer = actor(ctx, true);
  if (body.visit) {
    const added = await one(
      db,
      'INSERT INTO resource_visits(resource_id,visit) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING visit',
      [resourceId, id(body.visit)],
    );
    if (added) {
      await db.query('UPDATE resource_stats SET views=views+1 WHERE resource_id=$1', [resourceId]);
      await db.query(`INSERT INTO daily_stats(day,views) VALUES((now() AT TIME ZONE 'Asia/Shanghai')::date,1)
        ON CONFLICT(day) DO UPDATE SET views=daily_stats.views+1`);
    }
  }
  return one(
    db,
    `SELECT r.id,r.open,s.views,s.likes,s.comments,
    EXISTS(SELECT FROM reactions WHERE resource_id=r.id AND actor=$2 AND kind='like') liked
    FROM resources r JOIN resource_stats s ON s.resource_id=r.id WHERE r.id=$1`,
    [resourceId, viewer],
  );
}
async function reaction(ctx) {
  const { body, db } = ctx;
  const comment = Boolean(body.comment_id);
  if (comment) login(ctx);
  if (comment === Boolean(body.resource_id) || typeof body.liked !== 'boolean')
    fail(400, '请指定点赞对象和状态');
  await ctx.limit('reaction', 90, 60);
  const field = comment ? 'comment_id' : 'resource_id';
  const target = id(body[field]);
  const table = comment ? 'comments' : 'resource_stats';
  const where = comment ? "id=$1 AND status='published'" : 'resource_id=$1';
  const row = await one(db, `SELECT likes FROM ${table} WHERE ${where} FOR UPDATE`, [target]);
  if (!row) fail(404, '内容不可用');
  const changed = await one(
    db,
    body.liked
      ? `INSERT INTO reactions(${field},actor) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`
      : `DELETE FROM reactions WHERE ${field}=$1 AND actor=$2 AND kind='like' RETURNING id`,
    [target, actor(ctx, true)],
  );
  if (changed)
    await db.query(`UPDATE ${table} SET likes=likes+$2 WHERE ${where}`, [target, body.liked ? 1 : -1]);
  return { liked: body.liked, likes: Number(row.likes) + (changed ? (body.liked ? 1 : -1) : 0) };
}
function text(raw) {
  if (typeof raw !== 'string' || raw.length > 10000 || raw.includes('\0'))
    fail(400, '请输入一万字以内的评论');
  return raw.trim();
}
async function publishChange(ctx, row, previous) {
  const { db } = ctx;
  const delta = Number(row.status === 'published') - Number(previous === 'published');
  if (delta)
    await db.query('UPDATE resource_stats SET comments=comments+$2 WHERE resource_id=$1', [
      row.resource_id,
      delta,
    ]);
  if (delta !== 1 || row.notified) return;
  const recipients = await db.query(
    `SELECT u.id,r.path,r.title,p.user_id=u.id AS reply
    FROM resources r LEFT JOIN comments p ON p.id=$2 CROSS JOIN users u
    WHERE r.id=$1 AND u.id<>$3 AND u.status='active' AND (u.role='owner' OR u.id=p.user_id)`,
    [row.resource_id, row.parent_id, row.user_id],
  );
  for (const recipient of recipients.rows) {
    const link = new URL(recipient.path, ctx.origin);
    link.hash = `comment-${row.id}`;
    await ctx.notify(
      recipient.id,
      null,
      recipient.reply ? '你的评论有新回复' : '博客收到新评论',
      `${recipient.title}\n${row.body.slice(0, 300)}\n${link}`,
    );
  }
  await db.query('UPDATE comments SET notified=true WHERE id=$1', [row.id]);
}
async function lockedComment(db, value) {
  const row = await one(db, 'SELECT * FROM comments WHERE id=$1 FOR UPDATE', [id(value)]);
  if (!row) fail(404, '评论不存在');
  return row;
}
export async function moderate(ctx, value, action) {
  if (!moderator(login(ctx))) fail(403, '需要审核权限');
  const old = await lockedComment(ctx.db, value);
  if (['pin', 'unpin'].includes(action)) {
    return one(ctx.db, 'UPDATE comments SET pinned=$2 WHERE id=$1 RETURNING *', [value, action === 'pin']);
  }
  const statuses = new Map([
    ['publish', 'published'],
    ['restore', 'published'],
    ['hide', 'hidden'],
    ['delete', 'deleted'],
  ]);
  if (!statuses.has(action)) fail(400, '无效审核操作');
  const row = await one(
    ctx.db,
    `UPDATE comments SET status=$2,pinned=pinned AND $2='published' WHERE id=$1 RETURNING *`,
    [value, statuses.get(action)],
  );
  await publishChange(ctx, row, old.status);
  return row;
}
async function write(ctx, value) {
  const user = login(ctx);
  const { db, body } = ctx;
  await ctx.limit(`comment:${user.id}`, 12, 60);
  const old = value ? await lockedComment(db, value) : null;
  if (old && old.user_id !== user.id) fail(403, '仅可修改自己的评论');
  if (ctx.method === 'DELETE') {
    const row = await one(db, "UPDATE comments SET status='deleted',pinned=false WHERE id=$1 RETURNING *", [
      value,
    ]);
    await publishChange(ctx, row, old.status);
    return { id: value, status: row.status };
  }
  if (old && !['published', 'pending'].includes(old.status)) fail(409, '评论已不可编辑');
  const resourceId = old?.resource_id ?? id(body.resource_id);
  const resource = await one(db, 'SELECT open FROM resources WHERE id=$1 FOR SHARE', [resourceId]);
  if (!resource?.open) fail(409, '这篇文章已关闭评论');
  const parent = body.parent_id ? id(body.parent_id) : null;
  if (
    !old &&
    parent &&
    !(await one(
      db,
      "SELECT id FROM comments WHERE id=$1 AND resource_id=$2 AND status='published' FOR SHARE",
      [parent, resourceId],
    ))
  )
    fail(409, '回复对象已不可用');
  const content = text(body.body);
  const images = body.media ?? [];
  if (!Array.isArray(images) || images.length > 4 || new Set(images).size !== images.length)
    fail(400, '每条评论最多附四张不同的图片');
  if (!content && !images.length) fail(400, '请填写评论或添加图片');
  if (images.length) {
    const found = await db.query(
      "SELECT id FROM media WHERE id=ANY($1::uuid[]) AND kind='image' AND user_id=$2 FOR SHARE",
      [images.map(id), user.id],
    );
    if (found.rows.length !== images.length) fail(400, '图片已过期或不可用，请重新上传');
  }
  const status = ctx.settings.moderation && !moderator(user) ? 'pending' : 'published';
  const row = old
    ? await one(db, 'UPDATE comments SET body=$2,status=$3,edited_at=now() WHERE id=$1 RETURNING *', [
        value,
        content,
        status,
      ])
    : await one(
        db,
        'INSERT INTO comments(resource_id,user_id,parent_id,body,status) VALUES($1,$2,$3,$4,$5) RETURNING *',
        [resourceId, user.id, parent, content, status],
      );
  if (old) await db.query('DELETE FROM comment_media WHERE comment_id=$1', [value]);
  for (const [index, image] of images.entries())
    await db.query('INSERT INTO comment_media(comment_id,media_id,position) VALUES($1,$2,$3)', [
      row.id,
      image,
      index,
    ]);
  await publishChange(ctx, row, old?.status);
  return { id: row.id, status };
}
async function list(ctx) {
  const { db, query, user } = ctx;
  const resource = id(query.get('resource')),
    parent = query.get('parent') || null,
    target = query.get('target') || null;
  const offset = Math.max(0, parseInt(query.get('offset')) || 0);
  const order =
    { __proto__: null, old: 'c.created_at', hot: 'c.likes DESC,c.created_at DESC' }[query.get('sort')] ||
    'c.created_at DESC';
  const rows = (
    await db.query(
      `WITH RECURSIVE visible(id,parent_id) AS (
 SELECT id,parent_id FROM comments WHERE resource_id=$1
   AND (status='published' OR (status='pending' AND user_id=$6))
 UNION
 SELECT p.id,p.parent_id FROM comments p JOIN visible v ON p.id=v.parent_id WHERE p.resource_id=$1
 )
 SELECT c.id,c.user_id,c.parent_id,c.body,c.status,c.likes,c.pinned,c.created_at,u.name,u.avatar_id,u.website,u.role,
 EXISTS(SELECT FROM reactions WHERE comment_id=c.id AND actor=$3) liked,
 ARRAY(SELECT media_id FROM comment_media WHERE comment_id=c.id ORDER BY position) media,
 EXISTS(SELECT FROM visible WHERE parent_id=c.id) replies
 FROM comments c JOIN visible v ON v.id=c.id JOIN users u ON u.id=c.user_id WHERE c.resource_id=$1 AND
 CASE WHEN $4::uuid IS NULL THEN c.parent_id IS NOT DISTINCT FROM $2::uuid ELSE c.id=$4 END
 ORDER BY c.pinned DESC,${order},c.id LIMIT 11 OFFSET $5`,
      [resource, parent, actor(ctx), target, offset, user?.id || null],
    )
  ).rows;
  return {
    total: !parent && !target && !offset
      ? Number((await one(db, 'SELECT comments FROM resource_stats WHERE resource_id=$1', [resource]))?.comments || 0)
      : undefined,
    more: rows.length > 10,
    items: rows.slice(0, 10).map((row) => {
      if (row.status !== 'published' && !(row.status === 'pending' && row.user_id === user?.id))
        return { id: row.id, parent_id: row.parent_id, replies: row.replies, status: 'removed' };
      return { ...row, html: render(row.body) };
    }),
  };
}
export async function discussion(ctx) {
  const { path, method, query, body, db } = ctx;
  if (method === 'POST' && path === '/resources') return visit(ctx);
  if (method === 'POST' && path === '/reactions') return reaction(ctx);
  if (method === 'GET' && path === '/stats') {
    const paths = query.getAll('path').slice(0, 50).map(canonical);
    return (
      await db.query(
        'SELECT a.path,s.views,s.likes,s.comments FROM resource_aliases a JOIN resource_stats s USING(resource_id) WHERE a.path=ANY($1::text[])',
        [paths],
      )
    ).rows;
  }
  if (method === 'GET' && path === '/comments') return list(ctx);
  if (method === 'POST' && path === '/comments/preview') {
    await ctx.limit('preview', 180, 60);
    return { html: render(text(body.body)) };
  }
  if (method === 'POST' && path === '/comments') return write(ctx);
  if (['PATCH', 'DELETE'].includes(method) && path.startsWith('/comments/'))
    return write(ctx, path.slice(10));
}
