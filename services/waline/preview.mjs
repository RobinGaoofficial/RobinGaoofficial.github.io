// Temporary adapter for the existing Vercel project's shared root directory.
import { cp, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const env = process.env;
if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'codex/robin-interactions') {
  throw new Error('This adapter only builds the Robin interactions preview branch.');
}
const source = new URL('../interactions/', import.meta.url);
if (process.argv[2] === 'prepare') {
  for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches/sanitize-html.patch']) {
    await cp(new URL(file, source), file);
  }
} else if (process.argv[2] === 'build') {
  for (const file of ['src', 'public', 'database', 'build.js']) {
    await cp(new URL(file, source), file, { recursive: true });
  }
  execFileSync(process.execPath, ['--no-experimental-require-module', 'build.js'], { stdio: 'inherit' });
  const required = ['DATABASE_URL','BLOG_ORIGIN','SERVICE_ORIGIN','OWNER_EMAIL','AUTH_SECRET',
    'SMTP_HOST','SMTP_PORT','SMTP_FROM','SMTP_USER','SMTP_PASSWORD',
    'R2_ENDPOINT','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY'];
  const missing = required.filter(name => !env[name]);
  if (missing.length) throw new Error('Missing preview settings: ' + missing.join(', '));
  if (env.SERVICE_ORIGIN !== 'https://comments-test.gaobinbin.dev') {
    throw new Error('Check the preview SERVICE_ORIGIN.');
  }
  if (env.MIGRATION_DATABASE_URL) {
    const direct = new URL(env.MIGRATION_DATABASE_URL);
    const pooled = new URL(env.DATABASE_URL);
    if (pooled.hostname.replace('-pooler.', '.') !== direct.hostname || pooled.pathname !== direct.pathname) {
      throw new Error('Preview database connections must use the same Neon endpoint and database.');
    }
    execFileSync(process.execPath, ['database/migrate.js'], { stdio: 'inherit' });
  }
  const preview = await readFile(new URL('./preview.html', import.meta.url));
  await writeFile('public/index.html', preview);
} else {
  throw new Error('Expected prepare or build');
}
