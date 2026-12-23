// Admin only.  GET -> { users }   POST { action: 'add'|'update'|'remove', username, name, role, password, active }
import { users as envUsers, verify, send } from './_lib.js';
import { readAccounts, writeAccounts, hashPassword, storageReady } from './_accounts.js';

const ROLES = ['admin', 'staff', 'viewer'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const publicList = (stored) => [
  ...envUsers().map((u) => ({ username: u.username, name: u.name || u.username, role: u.role === 'admin' ? 'admin' : 'viewer', active: true, fixed: true })),
  ...stored.map(({ username, name, role, active }) => ({ username, name, role, active, fixed: false })),
];

export default async function handler(req, res) {
  try {
    const me = await verify(req);
    if (!me) return send(res, 401, { error: 'Please sign in again.' });
    if (me.role !== 'admin') return send(res, 403, { error: 'Only an admin can manage users.' });
    if (!storageReady()) return send(res, 503, { error: 'Connect the storage backend first (GITHUB_TOKEN and GITHUB_REPO).' });
    const { list, version } = await readAccounts();
    if (req.method === 'GET') return send(res, 200, { users: publicList(list) });
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

    const { action, password, active, role } = req.body || {};
    const username = String((req.body || {}).username || '').trim();
    const name = String((req.body || {}).name || '').trim();
    if (envUsers().some((u) => same(u.username, username))) throw fail(400, 'That account is set on Vercel (ADMIN_USERS) and is changed there.');
    const index = list.findIndex((u) => same(u.username, username));
    const checkPassword = () => { if (String(password || '').length < 8) throw fail(400, 'Use a password of at least 8 characters.'); };

    if (action === 'add') {
      if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) throw fail(400, 'User ID: 3-30 letters, numbers, dot, dash or underscore.');
      if (index >= 0) throw fail(400, 'That User ID already exists.');
      if (!name || !ROLES.includes(role)) throw fail(400, 'Name and role are required.');
      checkPassword();
      list.push({ username, name, role, active: true, ...(await hashPassword(password)) });
    } else {
      if (index < 0) throw fail(404, 'User not found.');
      if (same(username, me.username)) throw fail(400, 'You cannot change or remove your own account here.');
      if (action === 'remove') list.splice(index, 1);
      else if (action === 'update') {
        if (!name || !ROLES.includes(role)) throw fail(400, 'Name and role are required.');
        Object.assign(list[index], { name, role, active: !!active });
        if (password) {
          checkPassword();
          Object.assign(list[index], await hashPassword(password));
        }
      } else throw fail(400, 'Unknown action.');
    }
    await writeAccounts(list, version, me.username);
    return send(res, 200, { users: publicList(list) });
  } catch (e) {
    console.error(e);
    return send(res, e.status || 500, { error: e.status ? e.message : 'Could not update users.' });
  }
}
