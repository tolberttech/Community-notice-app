import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { DAY } from './constants.js';

const scrypt = promisify(crypto.scrypt);
const COST = { N: 16384, r: 8, p: 1 };
export const SESSION_MS = 180 * DAY;

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, COST);
  return `${salt.toString('base64')}.${key.toString('base64')}`;
}

const DUMMY = `${Buffer.alloc(16).toString('base64')}.${Buffer.alloc(32).toString('base64')}`;

// Always does the same amount of work, even when there is no such account.
export async function checkPassword(password, stored) {
  const [salt, key] = (stored || DUMMY).split('.').map((p) => Buffer.from(p, 'base64'));
  const got = await scrypt(password.normalize('NFKC'), salt, 32, COST);
  return crypto.timingSafeEqual(got, key) && Boolean(stored);
}

export function createSession(db, userId) {
  const token = randomToken(32);
  db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, Date.now() + SESSION_MS);
  return token;
}

export function readSession(db, token) {
  if (!token) return null;
  return db.get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
    sha256(token), Date.now(),
  ) || null;
}

// Accepts how people really write Liberian numbers (0886 123 456, 886123456,
// +231 88 612 3456) and full international numbers for family abroad.
export function normalizePhone(input) {
  const text = String(input || '').trim();
  let digits = text.replace(/\D/g, '');
  const international = text.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (international || (digits.startsWith('231') && digits.length >= 10)) {
    if (digits.startsWith('231')) digits = digits.slice(3);
    else return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }
  digits = digits.replace(/^0/, '');
  return /^[1-9]\d{6,8}$/.test(digits) ? `+231${digits}` : null;
}

export const displayPhone = (p) => (p && p.startsWith('+231') ? `0${p.slice(4)}` : p || '');

export const isStaff = (u) => Boolean(u) && (u.role === 'moderator' || u.role === 'admin');
export const isOfficial = (u) => Boolean(u) && (Boolean(u.verified) || isStaff(u));

// Small in-memory limiter. Mobile networks put many people behind one address,
// so per-IP limits are loose and the tight ones are per account or phone.
export function createLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  }, 60_000);
  timer.unref();
  const live = (key) => {
    const h = hits.get(key);
    return h && h.until > Date.now() ? h : null;
  };
  return {
    blocked: (key, max) => (live(key)?.n || 0) >= max,
    add(key, minutes) {
      const h = live(key);
      if (h) h.n++;
      else hits.set(key, { n: 1, until: Date.now() + minutes * 60_000 });
    },
    take(key, max, minutes) {
      if (this.blocked(key, max)) return false;
      this.add(key, minutes);
      return true;
    },
    clear: (key) => hits.delete(key),
    stop: () => clearInterval(timer),
  };
}
