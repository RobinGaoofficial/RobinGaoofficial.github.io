import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';
export async function migrate(db) {
  const dir = new URL('./migrations/', import.meta.url);
  const exec = (sql) => (db.exec ? db.exec(sql) : db.query(sql));
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(742019)');
    await exec(`CREATE SCHEMA IF NOT EXISTS robin; SET LOCAL search_path=robin,public;
 CREATE TABLE IF NOT EXISTS robin.schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz DEFAULT now())`);
    for (const name of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) {
      const sql = (await readFile(new URL(name, dir), 'utf8')).replaceAll('\r\n', '\n');
      const hash = createHash('sha256').update(sql).digest('hex');
      const old = (await db.query('SELECT checksum FROM schema_migrations WHERE version=$1', [name])).rows[0];
      if (old && old.checksum !== hash) throw Error(`Applied migration changed: ${name}`);
      if (old) continue;
      await exec(sql);
      await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)', [name, hash]);
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
if (import.meta.main) {
  const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) throw Error('Set MIGRATION_DATABASE_URL or DATABASE_URL');
  const db = new pg.Client({ connectionString });
  try {
    await db.connect();
    await migrate(db);
    console.log('Robin schema migrations applied.');
  } catch (error) {
    console.error('Robin migration failed', error.code || error.name);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
