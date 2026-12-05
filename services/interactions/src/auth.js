import { randomBytes, randomInt } from 'node:crypto';
import { Secret } from 'otpauth';
import { fail } from './shared.js';
import { digest, proof, nonce, hashPassword, matches, seal, open, totpStep } from './auth/crypto.js';
import { oauth, providerEnabled } from './auth/oauth.js';
export { providerEnabled };

const sessionName = '__Host-robin';
const invalid = () => fail(401, '邮箱、密码或验证码有误，或验证码已过期');
const one = async (db, sql, params) => (await db.query(sql, params)).rows[0];
function emailOf(value) {
  const email = String(value || '')
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email))
    fail(400, '请输入有效邮箱');
  return email;
}
function nameOf(value) {
  const name = typeof value === 'string' && value.trim();
  if (!name || name.length > 50) fail(400, '昵称需为 1 至 50 个字符');
  return name;
}
function passwordOf(password) {
  if (typeof password !== 'string' || password.length < 6 || password.length > 256)
    fail(400, '密码需为 6 至 256 个字符');
  return password;
}
export async function currentUser(ctx) {
  const token = ctx.cookie(sessionName);
  if (!token) return null;
  return (
    (await one(
      ctx.db,
      `SELECT u.id,u.name,u.role,u.website,u.avatar_id FROM users u
    JOIN sessions s ON s.user_id=u.id WHERE s.digest=$1 AND s.expires_at>now() AND u.status='active'`,
      [digest(token)],
    )) || null
  );
}
async function session(ctx, id) {
  const token = nonce();
  const remember = ctx.body.remember === true;
  const seconds = remember ? 2592000 : 43200;
  await ctx.db.query('DELETE FROM sessions WHERE digest=$1', [digest(ctx.cookie(sessionName) || '')]);
  await ctx.db.query(
    `INSERT INTO sessions(user_id,digest,device,expires_at)
    VALUES ($1,$2,$3,now()+$4*interval '1 second')`,
    [id, digest(token), (ctx.req.headers['user-agent'] || '未知设备').slice(0, 160), seconds],
  );
  ctx.setCookie(sessionName, token, remember ? seconds : undefined);
  return { ok: true };
}
async function checkFactor(ctx, id) {
  const mfa = await one(ctx.db, 'SELECT * FROM mfa_credentials WHERE user_id=$1 FOR UPDATE', [id]);
  if (!mfa) return;
  const token = String(ctx.body.factor || '').trim();
  if (!token) fail(401, '请输入双重验证码或恢复码');
  const recovery = digest(token);
  if (mfa.recovery_hashes.includes(recovery)) {
    await ctx.db.query(
      'UPDATE mfa_credentials SET recovery_hashes=array_remove(recovery_hashes,$2) WHERE user_id=$1',
      [id, recovery],
    );
    await ctx.notify(
      id,
      null,
      '已使用恢复码',
      '一个双重验证恢复码已使用。如需新的恢复码，请重新设置双重验证。',
    );
    return;
  }
  const step = totpStep(open(mfa.encrypted_secret, id), token, mfa.last_step);
  if (step === null) invalid();
  await ctx.db.query('UPDATE mfa_credentials SET last_step=$2 WHERE user_id=$1', [id, step]);
}
async function validPassword(ctx, id) {
  const row = await one(ctx.db, 'SELECT hash FROM password_credentials WHERE user_id=$1', [id]);
  return (await matches(passwordOf(ctx.body.password), row?.hash)) && Boolean(row);
}
async function revoke(ctx, id, all = true) {
  await ctx.db.query('DELETE FROM sessions WHERE user_id=$1 AND ($2 OR digest<>$3)', [
    id,
    all,
    digest(ctx.cookie(sessionName) || ''),
  ]);
  if (all) ctx.setCookie(sessionName, '', 0);
}
async function emailAuth(ctx, action) {
  const { db, body, settings } = ctx;
  const email = emailOf(body.email);
  const purpose = action === 'code' ? body.purpose : action;
  if (!['login', 'register', 'reset'].includes(purpose)) fail(400, '无效请求');
  const owner =
    process.env.OWNER_BOOTSTRAP === 'true' && email === process.env.OWNER_EMAIL?.trim().toLowerCase();
  if (purpose === 'register' && !owner && email === process.env.OWNER_EMAIL?.trim().toLowerCase())
    fail(403, '博主初始化已关闭');
  if (purpose === 'register' && !settings.registration && !owner) fail(403, '暂未开放注册');
  await ctx.limit('email:' + digest(email), 12, 600);
  const account = await one(
    db,
    `SELECT u.id,u.status FROM users u JOIN user_emails e ON e.user_id=u.id
    WHERE e.email=$1 FOR UPDATE OF u`,
    [email],
  );
  const user = account?.status === 'active' ? account : null;
  async function sendCode(purpose) {
    const code = String(randomInt(10000000, 100000000));
    await db.query(
      `INSERT INTO verification_tokens(purpose,identity,digest) VALUES ($1,$2,$3)
      ON CONFLICT(purpose,identity) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at`,
      [purpose, email, proof(purpose, email, code)],
    );
    await ctx.notify(
      null,
      email,
      purpose === 'register' ? '验证注册邮箱' : '重置密码',
      `验证码 ${code}，10 分钟内有效。`,
    );
  }
  if (action === 'code') {
    if (purpose === 'login') fail(400, '请选择注册或重置密码');
    await ctx.limit('mail:' + purpose + ':' + digest(email), 1, 60);
    if (purpose === 'register' ? !account : user) await sendCode(purpose);
    return { ok: true };
  }
  if (action === 'login') {
    if (!(await validPassword(ctx, user?.id || null))) {
      if (body.autoRegister !== true || !settings.registration) invalid();
      // Give incorrect passwords and unknown addresses the same response.
      // Only an unused address may receive a registration challenge.
      const reserved = email === process.env.OWNER_EMAIL?.trim().toLowerCase();
      try {
        await ctx.limit('mail:register:' + digest(email), 1, 60);
      } catch (error) {
        if (error.status !== 429) throw error;
        return { verificationRequired: true };
      }
      if (!account && (!reserved || owner)) await sendCode('register');
      return { verificationRequired: true };
    }
    await checkFactor(ctx, user.id);
    return session(ctx, user.id);
  }
  const consumed = await one(
    db,
    `DELETE FROM verification_tokens WHERE purpose=$1 AND identity=$2
    AND digest=$3 AND expires_at>now() RETURNING identity`,
    [purpose, email, proof(purpose, email, String(body.code || '').trim())],
  );
  if (!consumed) invalid();
  const hash = await hashPassword(passwordOf(body.password));
  if (action === 'register') {
    if (account) invalid();
    const created = await one(db, 'INSERT INTO users(name,role) VALUES ($1,$2) RETURNING id', [
      nameOf(body.name),
      owner ? 'owner' : 'reader',
    ]);
    await db.query('INSERT INTO user_emails(user_id,email,verified_at) VALUES ($1,$2,now())', [
      created.id,
      email,
    ]);
    await db.query('INSERT INTO password_credentials(user_id,hash) VALUES ($1,$2)', [created.id, hash]);
    return session(ctx, created.id);
  }
  if (!user) invalid();
  await checkFactor(ctx, user.id);
  await db.query('UPDATE password_credentials SET hash=$2 WHERE user_id=$1', [user.id, hash]);
  await revoke(ctx, user.id);
  await ctx.notify(user.id, email, '密码已重置', '所有设备已退出，请使用新密码登录。');
  return { ok: true };
}
export async function auth(ctx) {
  const { db, user, body: b, path, method } = ctx;
  if (path.startsWith('/auth/oauth/')) return oauth(ctx, session, checkFactor);
  if (method === 'POST' && /^\/auth\/(code|register|reset|login)$/.test(path))
    return emailAuth(ctx, path.slice(6));
  if (method === 'POST' && path === '/auth/logout') {
    await db.query('DELETE FROM sessions WHERE digest=$1', [digest(ctx.cookie(sessionName) || '')]);
    ctx.setCookie(sessionName, '', 0);
    return { ok: true };
  }
  if (!path.startsWith('/me/') && path !== '/notifications') return;
  if (!user) fail(401, '请登录');
  const id = user.id;
  if (method === 'GET') {
    const offset = Math.max(0, parseInt(ctx.query.get('offset')) || 0);
    if (path === '/me/details')
      return one(
        db,
        `SELECT email,coalesce(email_enabled,true) email_enabled,EXISTS(SELECT FROM mfa_credentials WHERE user_id=$1) mfa,ARRAY(SELECT provider FROM oauth_identities WHERE user_id=$1) providers FROM user_emails LEFT JOIN user_preferences USING(user_id) WHERE user_id=$1`,
        [id],
      );
    if (path === '/me/devices')
      return (
        await db.query(
          'SELECT id,device,created_at,digest=$2 AS current FROM sessions WHERE user_id=$1 AND expires_at>now() ORDER BY created_at DESC',
          [id, digest(ctx.cookie(sessionName))],
        )
      ).rows;
    if (path === '/notifications')
      return (
        await db.query(
          'SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC,id LIMIT 20 OFFSET $2',
          [id, offset],
        )
      ).rows;
    if (path === '/me/history')
      return (
        await db.query(
          'SELECT c.id,c.body,c.status,r.path,r.title FROM comments c JOIN resources r ON r.id=c.resource_id WHERE user_id=$1 ORDER BY c.created_at DESC,c.id LIMIT 20 OFFSET $2',
          [id, offset],
        )
      ).rows;
    return;
  }
  if (method !== 'POST') return;
  if (path === '/notifications')
    await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND id=$2', [id, b.id]);
  else if (path === '/me/devices')
    await db.query('DELETE FROM sessions WHERE user_id=$1 AND id=$2', [id, b.id]);
  else if (path === '/me/profile') {
    const website = String(b.website || '').trim();
    if (
      website &&
      (!URL.canParse(website) ||
        !['http:', 'https:'].includes(new URL(website).protocol) ||
        website.length > 500)
    )
      fail(400, '网站地址无效');
    if (
      b.avatar_id &&
      !(await one(db, "SELECT id FROM media WHERE id=$1 AND user_id=$2 AND kind='avatar' FOR SHARE", [
        b.avatar_id,
        id,
      ]))
    )
      fail(400, '头像不可用');
    await db.query('UPDATE users SET name=$2,website=$3,avatar_id=$4 WHERE id=$1', [
      id,
      nameOf(b.name),
      website,
      b.avatar_id || null,
    ]);
    await db.query(
      'INSERT INTO user_preferences VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET email_enabled=excluded.email_enabled',
      [id, !!b.email_enabled],
    );
  } else {
    await ctx.limit('security:' + id, 10, 600);
    await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [id]);
    if (!(await validPassword(ctx, id))) invalid();
    if (path === '/me/setup') {
      if (await one(db, 'SELECT 1 FROM mfa_credentials WHERE user_id=$1', [id])) fail(409, '已启用双重验证');
      const secret = new Secret().base32;
      await db.query(
        "INSERT INTO verification_tokens(purpose,identity,digest) VALUES('mfa',$1,$2) ON CONFLICT(purpose,identity) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at",
        [id, seal(secret, id)],
      );
      return { secret };
    }
    await checkFactor(ctx, id);
    let recovery;
    if (path === '/me/enable') {
      const pending = await one(
        db,
        "DELETE FROM verification_tokens WHERE purpose='mfa' AND identity=$1 AND expires_at>now() RETURNING digest",
        [id],
      );
      if (!pending) invalid();
      const step = totpStep(open(pending.digest, id), String(b.factor), -1);
      if (step === null) invalid();
      recovery = Array.from({ length: 8 }, () => randomBytes(12).toString('hex'));
      await db.query('INSERT INTO mfa_credentials VALUES($1,$2,$3,$4)', [
        id,
        pending.digest,
        recovery.map(digest),
        step,
      ]);
    } else if (path === '/me/disable') await db.query('DELETE FROM mfa_credentials WHERE user_id=$1', [id]);
    else if (path === '/me/password')
      await db.query('UPDATE password_credentials SET hash=$2 WHERE user_id=$1', [
        id,
        await hashPassword(passwordOf(b.next)),
      ]);
    else if (path === '/me/unlink')
      await db.query('DELETE FROM oauth_identities WHERE user_id=$1 AND provider=$2', [id, b.provider]);
    else if (path === '/me/delete') {
      if (user.role === 'owner') fail(409, '博主账号需要单独处理');
      await revoke(ctx, id);
      for (const table of [
        'notification_jobs',
        'notifications',
        'oauth_identities',
        'user_preferences',
        'password_credentials',
        'mfa_credentials',
        'user_emails',
      ])
        await db.query('DELETE FROM ' + table + ' WHERE user_id=$1', [id]);
      await db.query(
        "UPDATE users SET status='deleted',name='已注销',avatar_id=NULL,website='',role='reader' WHERE id=$1",
        [id],
      );
      return { ok: true };
    } else return;
    await revoke(ctx, id, false);
    await ctx.notify(id, null, '账号安全设置已更新', '如非本人操作，请及时重置密码。');
    return { ok: true, recovery };
  }
  return { ok: true };
}
