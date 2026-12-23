/* Admin login. Server auth (Vercel env vars) when available, otherwise a browser-only fallback. */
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
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

  async function hash(password, salt) {
    if (!crypto.subtle) throw new Error('Open the app over https, on localhost, or as a local file so passwords can be hashed.');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 150000, salt: new TextEncoder().encode(salt) }, key, 256));
  }

  function start(s) {
    session = s;
    sessionStorage.setItem(SESSION, JSON.stringify(s));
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
    canWrite: () => !!session && session.role === 'admin',
    needsSetup: () => mode === 'local' && users().length === 0,

    async login(username, password) {
      username = username.trim();
      if (mode === 'server') {
        const r = await fetch('api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || 'Sign-in failed.');
        start({ username: body.username, role: body.role, token: body.token, expires: body.expires, mode });
        return;
      }
      const u = users().find((x) => x.username.toLowerCase() === username.toLowerCase());
      if (!u || (await hash(password, u.salt)) !== u.hash) throw new Error('Wrong username or password.');
      start({ username: u.username, role: u.role, mode });
    },

    /** Local mode only: create an account (the first one is always an admin). */
    async addUser(username, password, role) {
      username = username.trim();
      const list = users();
      if (list.length && !this.canWrite()) throw new Error('Only an admin can add users.');
      if (!username) throw new Error('Username is required.');
      if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
      if (list.some((u) => u.username.toLowerCase() === username.toLowerCase())) throw new Error('That username already exists.');
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      list.push({ username, role: list.length ? role : 'admin', salt, hash: await hash(password, salt) });
      localStorage.setItem(USERS, JSON.stringify(list));
    },
    listUsers: () => users().map((u) => ({ username: u.username, role: u.role })),
    removeUser(username) {
      if (!this.canWrite()) throw new Error('Only an admin can remove users.');
      if (session.username === username) throw new Error('You cannot remove your own account.');
      localStorage.setItem(USERS, JSON.stringify(users().filter((u) => u.username !== username)));
    },
    logout() {
      session = null;
      sessionStorage.removeItem(SESSION);
    },
  };
})();
