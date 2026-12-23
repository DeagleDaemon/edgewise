import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Passwords: scrypt with a random salt, stored as scrypt$N$r$p$salt$hash (base64url), so the cost can be raised later and old
// hashes still check. N = 2^14 is OWASP's minimum and uses 16 MB while it runs, which suits the small server.
const N = 2 ** 14, R = 8, P = 1, KEY = 32;

const derive = (password: string, salt: Buffer, n: number, r: number, p: number) =>
  new Promise<Buffer>((ok, fail) => scrypt(password.normalize('NFC'), salt, KEY, { N: n, r, p, maxmem: 256 * n * r }, (e, k) => (e ? fail(e) : ok(k))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ['scrypt', N, R, P, salt.toString('base64url'), (await derive(password, salt, N, R, P)).toString('base64url')].join('$');
}

// Checked when no account has that email, so a wrong email takes as long as a wrong password and timing does not reveal who has one.
const NOBODY = hashPassword(randomBytes(32).toString('hex'));

export async function checkPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [scheme, n, r, p, salt, key] = (stored ?? (await NOBODY)).split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64url');
  const got = await derive(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return got.length === want.length && timingSafeEqual(got, want) && stored !== undefined;
}

/** Why a new password cannot be used, or undefined when it can. Length is the rule that matters (NIST SP 800-63B). */
export function passwordProblem(password: unknown, email?: string): string | undefined {
  if (typeof password !== 'string' || password.length < 12) return 'Use at least 12 characters.';
  if (password.length > 128) return 'Use at most 128 characters.';
  if (email && password.toLowerCase() === email.toLowerCase()) return "Don't use your email address.";
  return undefined;
}

export const normalizeEmail = (v: unknown): string | undefined => {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : undefined;
};

/** Random secrets (session cookies and access tokens). Only their SHA-256 is stored, so a copy of the database cannot be used to sign in. */
export const newSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
