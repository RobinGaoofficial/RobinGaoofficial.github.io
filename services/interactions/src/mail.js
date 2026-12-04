import nodemailer from 'nodemailer';
import { fail } from './shared.js';
export function mailReady() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}
export async function enqueue(ctx, userId, email, subject, text) {
  const { db, settings } = ctx;
  const direct = Boolean(email);
  if (userId) {
    await db.query('INSERT INTO notifications(user_id,subject,body) VALUES($1,$2,$3)', [
      userId,
      subject,
      text,
    ]);
    if (!direct && settings.email)
      email = (
        await db.query(
          `SELECT email FROM user_emails LEFT JOIN user_preferences USING(user_id) WHERE user_id=$1 AND coalesce(email_enabled,true)`,
          [userId],
        )
      ).rows[0]?.email;
  }
  if (!email) return;
  if (ctx.requireTransport && !mailReady()) {
    if (direct) fail(503, '邮件服务尚未配置');
    return;
  }
  const job = await db.query(
    `INSERT INTO notification_jobs(user_id,email,subject,body,expires_at) VALUES($1,$2,$3,$4,CASE WHEN $5 THEN now()+interval '10 minutes' END) RETURNING id`,
    [userId, email, subject, text, !userId],
  );
  ctx.jobs?.push(job.rows[0].id);
}
export async function smtp(job) {
  const env = process.env,
    port = Number(env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: true,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
  });
  await transport.sendMail({
    from: env.SMTP_FROM,
    to: job.email,
    subject: job.subject,
    text: job.body,
    messageId: `<${job.id}@${new URL(env.SERVICE_ORIGIN).hostname}>`,
  });
}
// Claim a short lease so a crashed worker can be retried without holding locks during SMTP.
export async function deliver(db, send = smtp, count = 5, id = null) {
  for (let i = 0; i < count; i++) {
    const job = (
      await db.query(
        `UPDATE notification_jobs SET lease=gen_random_uuid(),next_at=now()+interval '2 minutes' WHERE id=(SELECT id FROM notification_jobs WHERE status='pending' AND next_at<=now() AND (expires_at IS NULL OR expires_at>now()) AND ($1::uuid IS NULL OR id=$1) ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
        [id],
      )
    ).rows[0];
    if (!job) return;
    let sent = true;
    try {
      await send(job);
    } catch {
      sent = false;
    }
    await db.query(
      `UPDATE notification_jobs SET attempts=attempts+1,status=CASE WHEN $3 THEN 'sent' WHEN attempts>=4 THEN 'failed' ELSE 'pending' END,body=CASE WHEN $3 THEN '' ELSE body END,next_at=now()+interval '1 minute'*power(2,least(attempts,8)),lease=NULL WHERE id=$1 AND lease=$2`,
      [job.id, job.lease, sent],
    );
  }
}
