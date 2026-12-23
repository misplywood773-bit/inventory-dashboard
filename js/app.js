/* Boot, login screen, routing and the sync indicator. */
(function () {
  'use strict';
  const App = window.App;
  const { $, $$, toast, form } = App.ui;

  const main = () => $('#main');
  const loggedIn = () => !!App.auth.user();

  App.render = function () {
    if (!loggedIn()) return;
    const [page = 'dashboard', ...rest] = location.hash.slice(1).split('/');
    const arg = rest.length ? decodeURIComponent(rest.join('/')) : '';
    App.views.show(main(), page || 'dashboard', arg);
    const db = App.store.db();
    const total = db.sim_inventory.length + db.sales_kit_stock.length + db.head_office_assets.length + db.allocations_log.length + db.employees.length;
    $('#records').textContent = `Saved data: ${total.toLocaleString()} records`;
    $$('.nav a').forEach((a) => {
      const active = a.getAttribute('href') === `#${page || 'dashboard'}` || (page === 'employee' && a.getAttribute('href') === '#employees');
      a.classList.toggle('active', active);
    });
  };

  function showSync(state) {
    const el = $('#sync');
    el.textContent = state.text;
    el.className = `sync ${state.kind}`;
  }

  function onSyncClick() {
    if (App.sync.hasConflict()) {
      form({
        title: 'Sync conflict',
        submit: 'Continue',
        intro: 'The server data changed since this browser last synced, and you also have unsynced changes here. Choose which to keep.',
        fields: [{ name: 'choice', label: 'Resolution', type: 'select', wide: true, options: [['server', 'Use server data (download my copy first)'], ['mine', 'Overwrite server with my data']] }],
        async onSubmit(v) {
          if (v.choice === 'mine') await App.sync.keepMine();
          else await App.sync.takeServer();
        },
      });
    } else if (App.auth.mode() === 'server') {
      App.sync.pull();
    } else {
      location.hash = '#settings';
    }
  }

  async function enter() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    const u = App.auth.user();
    document.body.dataset.role = u.role;
    $('#who-name').textContent = u.name && u.name !== u.username ? u.name : u.role === 'admin' ? 'System Admin' : u.role === 'staff' ? 'HR / Staff' : 'View only';
    $('#who').textContent = `@${u.username} · ${u.role.toUpperCase()}`;
    App.render();
    await App.sync.pull();
    App.render();
  }

  function showLogin() {
    $('#app').hidden = true;
    $('#login').hidden = false;
    const setup = App.auth.needsSetup();
    $('#login-title').textContent = setup ? 'Create your admin account' : 'Welcome back';
    $('#login-note').textContent = setup
      ? 'First run: this account is stored only in this browser.'
      : 'Sign in to access your Inventory Dashboard';
    $('#login-form button[type=submit]').textContent = setup ? 'Create account' : 'Sign in';
    $('#login-form input[name=username]').focus();
  }

  /* Pick up teammates' changes, so people rarely edit an out-of-date copy. */
  function refresh() {
    if (!loggedIn() || document.visibilityState !== 'visible' || $('#modal').open) return;
    if (App.auth.mode() === 'server' && !App.store.meta().dirty) App.sync.pull(true);
  }

  async function boot() {
    await App.auth.init();

    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('.form-error', f);
      const button = $('button[type=submit]', f);
      err.textContent = '';
      button.disabled = true;
      try {
        const username = f.elements.username.value;
        const password = f.elements.password.value;
        if (App.auth.needsSetup()) await App.auth.createFirstAdmin(username, password);
        await App.auth.login(username, password);
        f.reset();
        await enter();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        button.disabled = false;
      }
    });
    $('#logout').addEventListener('click', () => { App.auth.logout(); location.hash = ''; location.reload(); });
    $('#export').addEventListener('click', App.views.exportNow);
    $('#sync').addEventListener('click', onSyncClick);
    $('#menu').addEventListener('click', () => {
      if (window.matchMedia('(max-width: 900px)').matches) document.body.classList.toggle('nav-open');
      else document.body.classList.remove('nav-collapsed');
    });
    $('#collapse').addEventListener('click', () => document.body.classList.add('nav-collapsed'));
    $('#eye').addEventListener('click', () => {
      const input = $('#login-form input[name=password]');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $('#eye').setAttribute('aria-pressed', String(show));
    });
    // Company logo: used when assets/logo.webp exists, otherwise the text logo stays.
    const logo = new Image();
    logo.onload = () => $$('.logo').forEach((box) => {
      $('img', box).src = logo.src;
      $('img', box).hidden = false;
      $('.logo-text', box).hidden = true;
    });
    logo.src = 'assets/logo.webp';
    main().addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      try { App.views.run(Number(b.dataset.h)); } catch (ex) { toast(ex.message, 'error'); }
    });
    window.addEventListener('hashchange', () => {
      document.body.classList.remove('nav-open');
      if ($('#modal').open) $('#modal').close();
      App.render();
      window.scrollTo(0, 0);
    });
    App.store.onChange(() => App.render());
    setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    App.sync.onState(showSync);
    showSync(App.sync.state());

    if (loggedIn()) await enter();
    else showLogin();
  }

  boot().catch((e) => {
    console.error(e);
    document.body.textContent = `The app could not start: ${e.message}`;
  });
})();
