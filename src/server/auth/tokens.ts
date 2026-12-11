import { createHmac, randomBytes } from 'node:crypto';

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (at least 32 characters)');
  return s;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens are stored only as an HMAC so a database copy cannot be used to log in. */
export function hashToken(token: string): string {
  return createHmac('sha256', secret()).update(token).digest('hex');
}
