import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hashPassword, matches, seal, open, totpStep } from '../src/auth/crypto.js';
import { TOTP, Secret } from 'otpauth';

test('scrypt salts independently and verifies Unicode passwords', async () => {
  const password = '个人博客 2026 abc';
  const hash = await hashPassword(password);
  assert.notEqual(await hashPassword(password), hash);
  assert.equal(await matches(password, hash), true);
  assert.equal(await matches('另一个密码 2026', hash), false);
});

test('encrypted MFA secrets bind to the account, and a time step is accepted once', () => {
  process.env.AUTH_SECRET = randomBytes(32).toString('hex');
  const secret = new Secret().base32;
  const ciphertext = seal(secret, 'one');
  assert.equal(open(ciphertext, 'one'), secret);
  assert.throws(() => open(ciphertext, 'two'));
  const now = Date.now();
  const token = new TOTP({ secret }).generate({ timestamp: now });
  const step = totpStep(secret, token, -1, now);
  assert.equal(step, Math.floor(now / 30000));
  assert.equal(totpStep(secret, token, step, now), null);
});
