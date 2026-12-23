/* Login and user accounts. Server auth when configured on Vercel, otherwise a browser-only fallback.
   Roles: admin (everything), staff (add, issue, return, import), viewer (read only). */
(function () {
  'use strict';
  const App = window.App;
  const USERS = 'inv.users.v1';
  const SESSION = 'inv.session.v1';
  const MODE = 'inv.authmode.v1';

  let mode = 'local';
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(SESSION)); } catch (e) { /* ignore */ }

  const users = () => JSON.parse(localStorage.getItem(USERS) || '[]');
  const save = (list) => localStorage.setItem(USERS, JSON.stringify(list));
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  async function hash(password, salt) {
    if (!crypto.subtle) throw new Error('Open the app over https, on localhost, or as a local file so passwords can be hashed.');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 150000, salt: new TextEncoder().encode(salt) }, key, 256));
  }
  const credentials = async (password) => {
    if (String(password).length < 8) throw new Error('Use a password of at least 8 characters.');
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return { salt, hash: await hash(password, salt) };
  };

  function start(s) {
    session = s;
    sessionStorage.setItem(SESSION, JSON.stringify(s));
  }

  async function usersApi(body) {
    const r = await fetch('api/users', {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Request failed (${r.status}).`);
    return data.users;
  }

  /** Local-mode account changes. */
  async function localChange({ action, username, name, role, password, active }) {
    const list = users();
    const i = list.findIndex((u) => same(u.username, username));
    if (action === 'add') {
      if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) throw new Error('User ID: 3-30 letters, numbers, dot, dash or underscore.');
      if (i >= 0) throw new Error('That User ID already exists.');
      list.push(Object.assign({ username, name: name || username, role, active: true }, await credentials(password)));
    } else {
      if (i < 0) throw new Error('User not found.');
      if (session && same(username, session.username)) throw new Error('You cannot change or remove your own account here.');
      if (action === 'remove') list.splice(i, 1);
      else {
        Object.assign(list[i], { name: name || username, role, active: !!active });
        if (password) Object.assign(list[i], await credentials(password));
      }
    }
    save(list);
  }

  App.auth = {
    async init() {
      if (location.protocol !== 'file:') {
        try {
          const r = await fetch('api/auth', { cache: 'no-store' });
          if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
            mode = (await r.json()).configured ? 'server' : 'local';
            localStorage.setItem(MODE, mode);
          } else if (r.status === 404) {
            mode = 'local';
          } else {
            mode = localStorage.getItem(MODE) || 'local';
          }
        } catch (e) {
          // Offline: never silently downgrade a server-protected deployment.
          mode = localStorage.getItem(MODE) || 'local';
        }
      }
      if (session && session.mode !== mode) this.logout();
      if (session && session.expires && session.expires < Date.now()) this.logout();
    },
    mode: () => mode,
    user: () => session,
    token: () => (session && session.token) || '',
    canWrite: () => !!session && (session.role === 'admin' || session.role === 'staff'),
    isAdmin: () => !!session && session.role === 'admin',
    needsSetup: () => mode === 'local' && users().length === 0,

    async login(username, password) {
      username = username.trim();
      if (mode === 'server') {
        const r = await fetch('api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || 'Sign-in failed.');
        start({ username: body.username, name: body.name, role: body.role, token: body.token, expires: body.expires, mode });
        return;
      }
      const u = users().find((x) => same(x.username, username));
      if (!u || u.active === false || (await hash(password, u.salt)) !== u.hash) throw new Error('Wrong username or password.');
      start({ username: u.username, name: u.name || u.username, role: u.role, mode });
    },

    /** Local mode, first run only: the first account is always an admin. */
    async createFirstAdmin(username, password) {
      if (users().length) throw new Error('An admin account already exists.');
      await localChange({ action: 'add', username: username.trim(), role: 'admin', password });
    },

    async listUsers() {
      if (!this.isAdmin()) throw new Error('Only an admin can manage users.');
      if (mode === 'server') return usersApi();
      return users().map((u) => ({ username: u.username, name: u.name || u.username, role: u.role, active: u.active !== false, fixed: false }));
    },
    async changeUser(change) {
      if (!this.isAdmin()) throw new Error('Only an admin can manage users.');
      if (mode === 'server') await usersApi(change);
      else await localChange(change);
    },

    logout() {
      session = null;
      sessionStorage.removeItem(SESSION);
    },
  };
})();
