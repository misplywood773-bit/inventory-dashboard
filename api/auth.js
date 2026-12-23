// GET  -> { configured }         POST {username,password} -> { token, username, name, role, expires }
import { users, authConfigured, sign, samePassword, send } from './_lib.js';
import { readAccounts, hashPassword, storageReady } from './_accounts.js';

const TTL = 8 * 60 * 60 * 1000;

async function check(username, password) {
  const fixed = users().find((u) => u.username.toLowerCase() === username.toLowerCase());
  if (fixed) {
    return (await samePassword(password, fixed.password)) ? { username: fixed.username, name: fixed.name || fixed.username, role: fixed.role === 'admin' ? 'admin' : 'viewer' } : null;
  }
  if (!storageReady()) return null;
  const u = (await readAccounts()).list.find((x) => x.username.toLowerCase() === username.toLowerCase());
  const { hash } = await hashPassword(password, u ? u.salt : 'no-such-user');
  if (!u || !u.active || !(await samePassword(hash, u.hash))) return null;
  // "pv" ties the token to this password, so a reset signs the person out.
  return { username: u.username, name: u.name, role: u.role, pv: u.salt };
}

export default async function handler(req, res) {
  if (req.method === 'GET') return send(res, 200, { configured: authConfigured() });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  if (!authConfigured()) return send(res, 503, { error: 'Server login is not configured.' });

  const { username = '', password = '' } = req.body || {};
  try {
    const user = await check(String(username).trim(), String(password));
    if (!user) {
      await new Promise((r) => setTimeout(r, 800)); // slows guessing; add a firewall rate limit too
      return send(res, 401, { error: 'Wrong username or password.' });
    }
    const expires = Date.now() + TTL;
    const token = await sign({ sub: user.username, exp: expires, pv: user.pv });
    return send(res, 200, { username: user.username, name: user.name, role: user.role, expires, token });
  } catch (e) {
    console.error(e);
    return send(res, e.status || 500, { error: e.status ? e.message : 'Sign-in failed on the server.' });
  }
}
