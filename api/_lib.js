// Shared helpers for the Vercel functions. Files starting with "_" are not exposed as routes.
// Uses only Web APIs (crypto.subtle, fetch), so there are no npm dependencies.

import { readAccounts, storageReady } from './_accounts.js';

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** ADMIN_USERS = [{"username":"admin","password":"...","role":"admin"}] */
export function users() {
  try {
    const list = JSON.parse(process.env.ADMIN_USERS || '[]');
    return Array.isArray(list) ? list.filter((u) => u && u.username && u.password) : [];
  } catch {
    console.error('ADMIN_USERS is not valid JSON');
    return [];
  }
}
export const authConfigured = () => users().length > 0 && (process.env.AUTH_SECRET || '').length >= 32;

const key = () => crypto.subtle.importKey('raw', enc.encode(process.env.AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export async function sign(payload) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', await key(), enc.encode(body)))}`;
}

/** Returns the signed-in user, or null. The account is re-read so removals and role changes apply at once. */
export async function verify(req) {
  if (!authConfigured()) return null;
  const [body, sig] = String(req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!body || !sig) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', await key(), fromB64url(sig), enc.encode(body)))) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!p.exp || p.exp < Date.now()) return null;
    const fixed = users().find((x) => x.username === p.sub);
    if (fixed) return { username: fixed.username, role: fixed.role === 'admin' ? 'admin' : 'viewer' };
    if (!storageReady()) return null;
    const u = (await readAccounts()).list.find((x) => x.username === p.sub);
    return u && u.active && u.salt === p.pv ? { username: u.username, role: u.role } : null;
  } catch {
    return null;
  }
}

/** Constant-time password comparison via digests. */
export async function samePassword(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  return p.reduce((diff, v, i) => diff | (v ^ q[i]), 0) === 0;
}

export const send = (res, status, body) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
};
