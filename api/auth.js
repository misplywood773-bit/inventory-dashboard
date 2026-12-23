// GET  -> { configured }         POST {username,password} -> { token, username, role, expires }
import { users, authConfigured, sign, samePassword, send } from './_lib.js';

const TTL = 8 * 60 * 60 * 1000;

export default async function handler(req, res) {
  if (req.method === 'GET') return send(res, 200, { configured: authConfigured() });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  if (!authConfigured()) return send(res, 503, { error: 'Server login is not configured.' });

  const { username = '', password = '' } = req.body || {};
  const user = users().find((u) => u.username.toLowerCase() === String(username).toLowerCase());
  const ok = await samePassword(password, user ? user.password : '\0');
  if (!user || !ok) {
    await new Promise((r) => setTimeout(r, 800)); // slows guessing; add a firewall rate limit too
    return send(res, 401, { error: 'Wrong username or password.' });
  }
  const role = user.role === 'admin' ? 'admin' : 'viewer';
  const expires = Date.now() + TTL;
  return send(res, 200, { username: user.username, role, expires, token: await sign({ sub: user.username, exp: expires }) });
}
