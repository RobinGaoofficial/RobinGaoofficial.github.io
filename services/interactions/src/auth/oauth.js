import { fail } from '../shared.js';
import { nonce, digest } from './crypto.js';
const providers = {
  github: ['https://github.com/login/oauth/authorize', 'https://github.com/login/oauth/access_token'],
  qq: ['https://graph.qq.com/oauth2.0/authorize', 'https://graph.qq.com/oauth2.0/token'],
};
export function providerEnabled(name, settings) {
  const prefix = name.toUpperCase();
  return (
    Object.hasOwn(providers, name) &&
    settings[name] === true &&
    process.env[prefix + '_VERIFIED'] === 'true' &&
    Boolean(process.env[prefix + '_CLIENT_ID'] && process.env[prefix + '_CLIENT_SECRET'])
  );
}
async function json(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) fail(502, '第三方授权失败');
  return response.json();
}
async function subject(name, params) {
  const token = await json(providers[name][1], {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({ ...params, fmt: 'json', grant_type: 'authorization_code' }),
  });
  if (!token.access_token) fail(401, '授权已失效');
  if (name === 'github') {
    const profile = await json('https://api.github.com/user', {
      headers: { Authorization: 'Bearer ' + token.access_token },
    });
    if (Number.isSafeInteger(profile.id)) return String(profile.id);
  } else {
    const result = await json(
      'https://graph.qq.com/oauth2.0/me?' +
        new URLSearchParams({ access_token: token.access_token, fmt: 'json' }),
    );
    if (String(result.client_id) === params.client_id && result.openid) return result.openid;
  }
  fail(401, '无法确认第三方账号');
}
export async function oauth(ctx, session, checkFactor) {
  const { db, method, query, user, body } = ctx;
  const [, , , name, action] = ctx.path.split('/');
  if (!providerEnabled(name, ctx.settings)) fail(404, '该登录方式尚未启用');
  const prefix = name.toUpperCase(),
    client_id = process.env[prefix + '_CLIENT_ID'],
    redirect_uri = ctx.base + '/api/v1/auth/oauth/' + name + '/callback';
  const cookie = '__Host-robin-oauth';
  if (action === 'start' && method === 'POST') {
    const target = new URL(body.returnTo || ctx.origin);
    if (![ctx.origin, ctx.base].includes(target.origin)) fail(400, '返回地址无效');
    const state = nonce(),
      browser = nonce();
    await db.query('INSERT INTO verification_tokens(purpose,identity,digest,payload) VALUES($1,$2,$3,$4)', [
      name,
      state,
      digest(browser),
      { id: user?.id || null, target: target.href },
    ]);
    ctx.setCookie(cookie, browser, 600);
    return {
      url:
        providers[name][0] +
        '?' +
        new URLSearchParams({
          client_id,
          redirect_uri,
          state,
          response_type: 'code',
          scope: name === 'qq' ? 'get_user_info' : '',
        }),
    };
  }
  if (action === 'finish' && method === 'POST') {
    const ticket = (
      await db.query(
        'DELETE FROM verification_tokens WHERE purpose=$1 AND identity=$2 AND expires_at>now() RETURNING payload',
        ['finish-' + name, digest(ctx.cookie(cookie) || '')],
      )
    ).rows[0];
    if (!ticket) fail(401, '请重新授权');
    const active = (
      await db.query(
        "SELECT u.id FROM users u JOIN oauth_identities o ON o.user_id=u.id WHERE o.provider=$1 AND o.subject=$2 AND u.id=$3 AND u.status='active' FOR UPDATE",
        [name, ticket.payload.subject, ticket.payload.id],
      )
    ).rows[0];
    if (!active) fail(401, '绑定已失效');
    await checkFactor(ctx, active.id);
    ctx.setCookie(cookie, '', 0);
    return session(ctx, active.id);
  }
  if (action !== 'callback' || method !== 'GET') return;
  const state = (
    await db.query(
      'DELETE FROM verification_tokens WHERE purpose=$1 AND identity=$2 AND digest=$3 AND expires_at>now() RETURNING payload',
      [name, query.get('state'), digest(ctx.cookie(cookie) || '')],
    )
  ).rows[0]?.payload;
  if (!state || state.id !== (user?.id || null) || !query.get('code')) fail(401, '请重新授权');
  const sub = await subject(name, {
    client_id,
    redirect_uri,
    client_secret: process.env[prefix + '_CLIENT_SECRET'],
    code: query.get('code'),
  });
  ctx.setCookie(cookie, '', 0);
  if (user) {
    await db.query('INSERT INTO oauth_identities VALUES($1,$2,$3)', [name, sub, user.id]);
    await ctx.notify(user.id, null, '已绑定第三方账号', name);
    return { redirect: state.target };
  }
  const row = (
    await db.query('SELECT user_id FROM oauth_identities WHERE provider=$1 AND subject=$2', [name, sub])
  ).rows[0];
  if (!row) fail(403, '请先通过邮箱注册并在个人中心绑定此账号');
  const ticket = nonce();
  await db.query('INSERT INTO verification_tokens(purpose,identity,digest,payload) VALUES($1,$2,$2,$3)', [
    'finish-' + name,
    digest(ticket),
    { id: row.user_id, subject: sub },
  ]);
  ctx.setCookie(cookie, ticket, 600);
  const target = new URL(state.target);
  target.searchParams.set('finishLogin', name);
  return { redirect: target.href };
}
