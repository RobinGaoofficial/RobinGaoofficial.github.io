import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { TOTP } from 'otpauth';

const derive = promisify(scrypt);
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
export const nonce = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('base64url');
function key(domain) {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error('Configure AUTH_SECRET with 32 random bytes or more');
  return createHmac('sha256', secret).update(domain).digest();
}
export const proof = (...values) =>
  createHmac('sha256', key('verification')).update(JSON.stringify(values)).digest('hex');

export async function hashPassword(password) {
  const salt = nonce();
  const hash = await derive(password, salt, 32, params);
  return `scrypt-v1:${salt}:${hash.toString('hex')}`;
}
export async function matches(password, hash = '') {
  const [version, salt, expected] = hash.split(':');
  const actual = await derive(password, salt || 'unknown', 32, params);
  return (
    version === 'scrypt-v1' &&
    expected?.length === 64 &&
    timingSafeEqual(actual, Buffer.from(expected, 'hex'))
  );
}
export function seal(text, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key('mfa'), iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(text), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
export function open(encoded, context) {
  const bytes = Buffer.from(encoded, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key('mfa'), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString();
}
export function totpStep(secret, token, previous, timestamp = Date.now()) {
  if (!/^\d{6}$/.test(token)) return null;
  const delta = new TOTP({ secret }).validate({ token, timestamp, window: 1 });
  const step = Math.floor(timestamp / 30000) + delta;
  return delta !== null && step > Number(previous) ? step : null;
}
