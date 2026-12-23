/* Keeps the browser copy in step with the backend (/api/sync). Local-first: works without a backend. */
(function () {
  'use strict';
  const App = window.App;
  const S = App.store;

  let state = { kind: 'local', text: 'Saved in this browser' };
  let backend = null;
  let timer = null;
  let busy = false;
  let conflict = false;
  const listeners = [];
  const set = (kind, text) => { state = { kind, text }; listeners.forEach((f) => f(state)); };

  async function call(method, body) {
    const r = await fetch('api/sync', {
      method,
      cache: 'no-store',
      headers: Object.assign({ Authorization: `Bearer ${App.auth.token()}` }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) {
      App.auth.logout();
      location.reload();
    }
    if (!r.ok) throw Object.assign(new Error(data.error || `Sync failed (${r.status}).`), { status: r.status, data });
    return data;
  }

  const remoteTables = (res) => (res.xlsx ? App.excel.fromBase64(res.xlsx) : S.normalise(res.tables));

  /** quiet: background refresh, which leaves the status and screen alone unless the server changed. */
  async function pull(quiet) {
    if (App.auth.mode() !== 'server') return set('local', 'Saved in this browser only');
    if (!quiet) set('busy', 'Checking server…');
    try {
      const res = await call('GET');
      if (!res.backend) return set('local', 'No backend configured: saved in this browser');
      backend = res.backend;
      const meta = S.meta();
      if (res.empty) {
        S.setBaseVersion(null);
        if (meta.dirty) return push();
        return set('ok', 'Connected, server is empty');
      }
      if (!meta.dirty) {
        if (quiet && meta.baseVersion === res.version) return set('ok', 'Synced');
        S.replace(remoteTables(res), { version: res.version });
        return set('ok', 'Synced');
      }
      if (meta.baseVersion === res.version) return push();
      conflict = true;
      set('warn', 'Conflict: click to resolve');
    } catch (e) {
      set('error', e.message);
    }
  }

  async function push(force) {
    if (!backend || !App.auth.canWrite() || (conflict && !force)) return;
    if (busy) return schedule();
    busy = true;
    set('busy', 'Syncing…');
    const { revision, baseVersion } = S.meta();
    const db = S.db();
    try {
      const body = { version: baseVersion, force: !!force };
      if (backend === 'github') body.xlsx = App.excel.toBase64(db);
      else body.tables = db;
      const res = await call('PUT', body);
      conflict = false;
      S.markSynced(res.version, revision);
      if (S.meta().dirty) schedule();
      else set('ok', 'Synced');
    } catch (e) {
      if (e.status === 409) {
        conflict = true;
        set('warn', 'Conflict: click to resolve');
      } else {
        set('error', `${e.message} Changes are kept here; click to retry.`);
      }
    } finally {
      busy = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => push(), 1500);
  }

  async function takeServer() {
    const res = await call('GET');
    App.excel.download(`my-unsynced-copy_${Date.now()}.xlsx`);
    S.replace(res.empty ? S.emptyDb() : remoteTables(res), { version: res.version || null });
    conflict = false;
    set('ok', 'Synced');
  }

  S.onChange((reason) => {
    if (reason !== 'change' || !backend) return;
    set(conflict ? 'warn' : 'busy', conflict ? 'Conflict: click to resolve' : 'Unsynced changes…');
    schedule();
  });
  window.addEventListener('online', () => backend && S.meta().dirty && push());

  App.sync = {
    pull,
    push,
    takeServer,
    keepMine: () => push(true),
    state: () => state,
    hasConflict: () => conflict,
    onState: (f) => listeners.push(f),
    reset() { backend = null; conflict = false; clearTimeout(timer); },
  };
})();
