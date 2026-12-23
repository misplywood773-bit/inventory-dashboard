/* One function per page. Each renders into `main`. */
(function () {
  'use strict';
  const App = window.App;
  const S = App.store;
  const A = App.actions;
  const { html, raw, $, $$, table, toast, form } = App.ui;
  const { assetLabel, isUnit, today, lower } = S.helpers;

  const canWrite = () => App.auth.canWrite();
  const isAdmin = () => App.auth.isAdmin();
  const adminBtn = (label, fn, cls) => (isAdmin() ? btn(label, fn, cls) : '');
  const empName = (id) => (S.employee(id) || {}).name || id;
  const empLink = (id) => (id ? html`<a href="#employee/${encodeURIComponent(id)}">${empName(id)}</a> <small class="muted">${id}</small>` : '');
  const badge = (text) => html`<span class="badge ${text === 'Allocated' || text === 'Inactive' ? 'b-out' : 'b-in'}">${text}</span>`;
  const itemName = (r) => (r.variant ? `${r.item} (${r.variant})` : r.item);

  /* Buttons register their handler here; one delegated listener in app.js runs them. */
  let handlers = [];
  const btn = (label, fn, cls = '') => html`<button type="button" class="${cls}" data-h="${handlers.push(fn) - 1}">${label}</button>`;
  const writeBtn = (label, fn, cls) => (canWrite() ? btn(label, fn, cls) : '');
  const run = (i) => handlers[i] && handlers[i]();

  const SUBTITLE = {
    Overview: 'Figures update automatically from stock and allocation records.',
    'SIM Cards': 'Incoming batches, pending stock and allocated SIMs.',
    'Sales Team Kit': 'Shirts, kits, files and bags: received, available and issued.',
    'Head Office Assets': 'Laptops, phones, accessories and system hardware.',
    Employees: 'Open a name to see everything that person holds.',
    'Employee Asset Profile': 'Current items and full history.',
    'Audit Trail': 'Every stock entry, allocation, return and transfer.',
    'Manage Users': 'Give your team their own login and choose what each person can do.',
  };
  const head = (title, ...actions) => html`<header class="page-head"><div><h1>${title}</h1>${SUBTITLE[title] ? html`<p>${SUBTITLE[title]}</p>` : ''}</div><div class="actions">${actions}</div></header>`;
  const kpi = (label, value, note, tone = 'blue', share) => html`<div class="card kpi ${tone}"><span>${label}</span><strong>${value.toLocaleString()}${share == null ? '' : html`<em>(${share}%)</em>`}</strong><small>${note}</small></div>`;
  const percent = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
  const TONES = ['blue', 'green', 'orange', 'purple'];

  function stockCards(rows) {
    return html`<div class="stock-cards">${rows.map((r, i) => {
      const low = r.received > 0 && r.available <= S.threshold(r.item);
      return html`<div class="card stock ${low ? 'low red' : TONES[i % TONES.length]}">
        <h3>${r.item}${low ? html` <span class="badge b-warn">⚠ Low</span>` : ''}</h3>
        <dl><div><dt>Received</dt><dd>${r.received}</dd></div><div><dt>Available</dt><dd>${r.available}</dd></div><div><dt>Issued</dt><dd>${r.allocated}</dd></div></dl>
        ${r.variants.length > 1 || (r.variants[0] && r.variants[0].variant) ? html`<small class="muted">${r.variants.map((v) => `${v.variant || 'No size'}: ${v.available}/${v.received}`).join(' · ')} (available/received)</small>` : ''}
      </div>`;
    })}</div>`;
  }

  function holdingsTable(host, list, key, showEmployee = true) {
    const rows = list.map((h) => Object.assign({}, h, { employee_name: empName(h.employee_id), department: (S.employee(h.employee_id) || {}).department || '', holding: h }));
    table(host, {
      key,
      rows,
      empty: 'Nothing is allocated.',
      filters: showEmployee ? [{ key: 'department', label: 'Department', options: [...new Set(rows.map((r) => r.department).filter(Boolean))].sort() }, { key: 'item', label: 'Item', options: [...new Set(rows.map((r) => r.item))].sort() }] : [],
      columns: [
        ...(showEmployee ? [{ label: 'Employee', render: (r) => empLink(r.employee_id) }, { label: 'Department', key: 'department' }] : []),
        { label: 'Item', render: (r) => itemName(r) },
        { label: 'Serial / number', render: (r) => (r.bundle_id ? `${r.ref_label} [${r.bundle_id}]` : r.ref_label || '—') },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Since', key: 'date' },
        { label: '', render: (r) => html`<span class="row-actions">${writeBtn('Return', () => A.returnItem(r.holding))}${writeBtn('Transfer', () => A.transferItem(r.holding))}</span>` },
      ],
    });
  }

  function logTable(host, list, key, pageSize = 25) {
    const rows = list.slice().reverse().map((l) => Object.assign({}, l, { who: l.employee_id ? empName(l.employee_id) : '' }));
    table(host, {
      key,
      rows,
      pageSize,
      search: pageSize > 10,
      empty: 'No activity yet.',
      filters: pageSize > 10 ? [{ key: 'action', label: 'Action', options: [...new Set(rows.map((r) => r.action))] }, { key: 'item', label: 'Item', options: [...new Set(rows.map((r) => r.item))].sort() }] : [],
      columns: [
        { label: 'Logged', render: (l) => new Date(l.timestamp).toLocaleString() },
        { label: 'Action', render: (l) => html`<span class="badge">${l.action.replace('_', ' ')}</span>` },
        { label: 'Item', render: (l) => (l.ref_label ? `${itemName(l)} · ${l.ref_label}` : itemName(l)) },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Employee', render: (l) => (l.from_employee_id ? html`${empLink(l.from_employee_id)} → ${empLink(l.employee_id)}` : empLink(l.employee_id)) },
        { label: 'Date', key: 'date' },
        { label: 'Remarks', key: 'remarks' },
        { label: 'By', key: 'admin' },
      ],
    });
  }

  /* ---------- pages ---------- */
  function dashboard(main) {
    const items = S.stockByItem();
    const sum = (f) => items.reduce((t, r) => t + r[f], 0);
    const sims = items.find((r) => r.item === 'SIM');
    const low = S.lowStock();
    const cats = Object.keys(S.ITEMS).map((c) => {
      const mine = items.filter((r) => r.category === c);
      return { label: S.CATEGORY_LABEL[c], available: mine.reduce((t, r) => t + r.available, 0), allocated: mine.reduce((t, r) => t + r.allocated, 0) };
    });
    const max = Math.max(1, ...cats.map((c) => c.available + c.allocated));
    const seg = (cls, n, label) => (n ? html`<i class="${cls}" style="width:${(n / max) * 100}%" title="${label}: ${n}"></i>` : '');
    const empty = !S.db().allocations_log.length && !sum('received');

    main.innerHTML = html`
      ${head('Overview', writeBtn('Add SIM batch', A.addSims), writeBtn('Issue kit', A.issueKit), writeBtn('Allocate asset', A.issueAsset, 'primary'))}
      ${empty ? html`<div class="card notice">No records yet. Add stock, ${canWrite() ? html`<a href="#import">import your existing Excel file</a>, or ${btn('load sample data', loadSample)}` : 'or ask an admin to add it'}.</div>` : ''}
      <div class="kpis">
        ${kpi('Total stock', sum('received'), 'All units on record', 'green')}
        ${kpi('Available', sum('available'), 'Units in stock', 'blue', percent(sum('available'), sum('received')))}
        ${kpi('Allocated', sum('allocated'), `${new Set(S.allHoldings().map((h) => lower(h.employee_id))).size} employees holding`, 'purple', percent(sum('allocated'), sum('received')))}
        ${kpi('Available SIMs', sims.available, `${sims.received} received, ${sims.allocated} allocated`, 'orange')}
        ${kpi('Low-stock alerts', low.length, low.length ? 'Items at or below threshold' : 'All above threshold', low.length ? 'red' : 'green')}
      </div>
      <div class="grid-2">
        <section class="card">
          <h2>Stock by category</h2>
          <div class="legend"><span><i class="s1"></i>Available</span><span><i class="s2"></i>Allocated</span></div>
          <div class="bars">${cats.map((c) => html`<div class="bar-row"><span>${c.label}</span><div class="bar">${seg('s1', c.available, 'Available')}${seg('s2', c.allocated, 'Allocated')}</div><b>${c.available} / ${c.allocated}</b></div>`)}</div>
          <small class="muted">Figures are available / allocated.</small>
        </section>
        <section class="card">
          <h2>Low stock</h2>
          ${low.length ? html`<ul class="plain">${low.map((r) => html`<li><span>⚠ ${r.item}</span><span><b>${r.available}</b> left <small class="muted">(alert at ${S.threshold(r.item)})</small></span></li>`)}</ul>` : html`<p class="muted">No alerts.</p>`}
        </section>
      </div>
      <section class="card"><h2>Recent allocation activity</h2><div id="recent"></div></section>`.toString();
    logTable($('#recent', main), S.db().allocations_log.filter((l) => ['ALLOCATE', 'RETURN', 'TRANSFER'].includes(l.action)).slice(-8), null, 8);
  }

  function sims(main) {
    const rows = S.db().sim_inventory.map((s) => Object.assign({}, s, { employee_name: s.employee_id ? empName(s.employee_id) : '' }));
    const r = S.stockByItem('SIM')[0];
    main.innerHTML = html`
      ${head('SIM Cards', writeBtn('Add SIM batch', A.addSims), writeBtn('Allocate SIM', () => A.issueSim(), 'primary'))}
      <div class="kpis">${kpi('Received', r.received, 'All SIMs on record', 'green')}${kpi('Pending / In stock', r.available, 'Ready to allocate', r.received && r.available <= S.threshold('SIM') ? 'red' : 'orange', percent(r.available, r.received))}${kpi('Allocated', r.allocated, 'With employees', 'blue', percent(r.allocated, r.received))}</div>
      <section class="card"><h2>SIM register</h2><div id="t"></div></section>`.toString();
    table($('#t', main), {
      key: 'sims',
      rows,
      empty: 'No SIMs yet. Add an incoming batch.',
      filters: [{ key: 'status', label: 'Status', options: ['In Stock', 'Allocated'] }, { key: 'batch_id', label: 'Batch', options: [...new Set(rows.map((x) => x.batch_id))] }],
      columns: [
        { label: 'SIM number / ICCID', render: (s) => html`<code>${s.sim_number}</code>` },
        { label: 'Mobile', key: 'mobile_number' },
        { label: 'Operator', key: 'operator' },
        { label: 'Batch', key: 'batch_id' },
        { label: 'Received', key: 'received_date' },
        { label: 'Status', render: (s) => badge(s.status) },
        { label: 'Holder', render: (s) => empLink(s.employee_id) },
        {
          label: '',
          render(s) {
            if (s.status !== 'Allocated') return html`<span class="row-actions">${writeBtn('Allocate', () => A.issueSim(s.sim_number))}${adminBtn('Delete', () => A.removeStock('sim', s.sim_number, `SIM ${s.sim_number}`), 'danger')}</span>`;
            const h = S.holdings(s.employee_id).find((x) => x.ref_id === s.sim_number);
            return html`<span class="row-actions">${writeBtn('Return', () => A.returnItem(h))}${writeBtn('Transfer', () => A.transferItem(h))}</span>`;
          },
        },
      ],
    });
  }

  function kits(main) {
    main.innerHTML = html`
      ${head('Sales Team Kit', writeBtn('Receive stock', A.receiveKit), writeBtn('Issue items', A.issueKit, 'primary'))}
      ${stockCards(S.stockByItem('SALES_KIT'))}
      <section class="card"><h2>Currently issued</h2><div id="held"></div></section>
      <section class="card"><h2>Recipient-wise history</h2><div id="hist"></div></section>
      <section class="card"><h2>Stock receipts</h2><div id="rcv"></div></section>`.toString();
    holdingsTable($('#held', main), S.allHoldings().filter((h) => h.category === 'SALES_KIT'), 'kit-held');
    logTable($('#hist', main), S.db().allocations_log.filter((l) => l.category === 'SALES_KIT' && l.employee_id), 'kit-hist', 15);
    table($('#rcv', main), {
      key: 'kit-rcv',
      rows: S.db().sales_kit_stock.slice().reverse(),
      empty: 'No stock received yet.',
      columns: [
        { label: 'Item', render: (r) => itemName(r) },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Received', key: 'received_date' },
        { label: 'Remarks', key: 'remarks' },
        { label: '', render: (r) => adminBtn('Delete', () => A.removeStock('kit', r.receipt_id, `${r.quantity} × ${itemName(r)}`), 'danger') },
      ],
    });
  }

  function assets(main) {
    const rows = S.db().head_office_assets.map((a) => Object.assign({}, a, { employee_name: a.employee_id ? empName(a.employee_id) : '', tracking: isUnit(a) ? a.status : 'Bulk' }));
    const sim = S.stockByItem('SIM')[0];
    main.innerHTML = html`
      ${head('Head Office Assets', writeBtn('Add stock', A.receiveAsset), writeBtn('Assign workstation', A.issueWorkstation), writeBtn('Allocate items', A.issueAsset, 'primary'))}
      <p class="muted">SIMs: <b>${sim.available}</b> available, <b>${sim.allocated}</b> allocated. <a href="#sims">Manage SIM cards</a></p>
      ${stockCards(S.stockByItem('HO_ASSET'))}
      <section class="card"><h2>Currently allocated</h2><div id="held"></div></section>
      <section class="card"><h2>Asset register</h2><div id="reg"></div></section>`.toString();
    holdingsTable($('#held', main), S.allHoldings().filter((h) => h.category === 'HO_ASSET'), 'ho-held');
    table($('#reg', main), {
      key: 'ho-reg',
      rows,
      empty: 'No assets yet.',
      filters: [{ key: 'item', label: 'Item', options: S.ITEMS.HO_ASSET }, { key: 'tracking', label: 'Status', options: ['In Stock', 'Allocated', 'Bulk'] }],
      columns: [
        { label: 'Item', key: 'item' },
        { label: 'Asset tag', key: 'asset_tag' },
        { label: 'Serial', key: 'serial_number' },
        { label: 'Brand / model', key: 'brand_model' },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Status', render: (a) => (a.tracking === 'Bulk' ? html`<span class="badge">Bulk lot</span>` : badge(a.status)) },
        { label: 'Holder', render: (a) => (isUnit(a) ? empLink(a.employee_id) : 'See allocated list') },
        { label: 'Received', key: 'received_date' },
        { label: '', render: (a) => (a.status === 'Allocated' && isUnit(a) ? '' : adminBtn('Delete', () => A.removeStock('asset', a.asset_id, `${a.item} ${assetLabel(a)}`), 'danger')) },
      ],
    });
  }

  function employees(main) {
    const held = S.allHoldings();
    const rows = S.db().employees.map((e) => Object.assign({}, e, { items: held.filter((h) => lower(h.employee_id) === lower(e.employee_id)).reduce((t, h) => t + h.quantity, 0) }));
    main.innerHTML = html`${head('Employees', writeBtn('Add employee', () => A.editEmployee(), 'primary'))}<section class="card"><div id="t"></div></section>`.toString();
    table($('#t', main), {
      key: 'emp',
      rows,
      empty: 'No employees yet. They are also created automatically when you allocate an item.',
      filters: [{ key: 'department', label: 'Department', options: [...new Set(rows.map((r) => r.department))].sort() }, { key: 'status', label: 'Status', options: ['Active', 'Inactive'] }],
      columns: [
        { label: 'Employee', render: (e) => empLink(e.employee_id) },
        { label: 'Department', key: 'department' },
        { label: 'Designation', key: 'designation' },
        { label: 'Status', render: (e) => badge(e.status || 'Active') },
        { label: 'Items held', key: 'items', num: true },
        { label: '', render: (e) => writeBtn('Edit', () => A.editEmployee(e.employee_id)) },
      ],
    });
  }

  function employee(main, id) {
    const e = S.employee(id);
    if (!e) { main.innerHTML = html`${head('Employee not found')}<p><a href="#employees">Back to employees</a></p>`.toString(); return; }
    const held = S.holdings(e.employee_id);
    const mine = S.db().allocations_log.filter((l) => [l.employee_id, l.from_employee_id].some((x) => x && lower(x) === lower(e.employee_id)));
    main.innerHTML = html`
      ${head('Employee Asset Profile', btn('Print', () => window.print()), writeBtn('Edit', () => A.editEmployee(e.employee_id)))}
      <section class="card profile">
        <h2>${e.name}</h2>
        <dl><div><dt>Employee ID</dt><dd>${e.employee_id}</dd></div><div><dt>Department</dt><dd>${e.department}</dd></div><div><dt>Designation</dt><dd>${e.designation}</dd></div><div><dt>Status</dt><dd>${badge(e.status || 'Active')}</dd></div><div><dt>Items held</dt><dd>${held.reduce((t, h) => t + h.quantity, 0)}</dd></div></dl>
      </section>
      <section class="card"><h2>Currently assigned</h2><div id="held"></div></section>
      <section class="card"><h2>History</h2><div id="hist"></div></section>`.toString();
    holdingsTable($('#held', main), held, null, false);
    logTable($('#hist', main), mine, null, 25);
  }

  function log(main) {
    main.innerHTML = html`${head('Audit Trail', btn('Export .xlsx', exportNow))}<section class="card"><div id="t"></div></section>`.toString();
    logTable($('#t', main), S.db().allocations_log, 'log', 50);
  }

  /* ---------- import ---------- */
  let imp = null; // {wb, name, sheet, type, headers, rows, mapping, results}

  function importPage(main) {
    if (!canWrite()) { main.innerHTML = html`${head('Import')}<p>Your role is read-only.</p>`.toString(); return; }
    main.innerHTML = html`
      ${head('Import existing data', btn('Export current data', exportNow))}
      <section class="card">
        <h2>1. Choose a file</h2>
        <p class="muted">.xlsx or .csv with a header row. Nothing is saved until you press Import. <a href="templates/inventory_import_template.xlsx" download>Download the template</a>.</p>
        <input type="file" id="file" accept=".xlsx,.xls,.csv">
      </section>
      <div id="step2"></div>`.toString();
    $('#file', main).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const wb = await App.excel.read(file);
        imp = { wb, name: file.name };
        chooseSheet(wb.SheetNames.find((n) => n.toLowerCase() !== 'instructions') || wb.SheetNames[0]);
        drawImport(main);
      } catch (err) {
        toast(`Could not read the file: ${err.message}`, 'error');
      }
    });
    if (imp) drawImport(main);
  }

  function chooseSheet(sheet) {
    const all = App.excel.rowsOf(imp.wb, sheet);
    const n = lower(sheet);
    const type = n.includes('sim') ? 'sims' : n.includes('kit') || n.includes('sales') ? 'kits' : n.includes('alloc') ? 'allocations' : n.includes('asset') ? 'assets' : n.includes('employee') ? 'employees' : imp.type || 'sims';
    Object.assign(imp, { sheet, type, headers: (all[0] || []).map(String), rows: all.slice(1).filter((r) => r.some((c) => String(c).trim() !== '')), results: null });
    imp.mapping = App.excel.guessMapping(type, imp.headers);
  }

  function drawImport(main) {
    const T = App.excel.TYPES;
    const host = $('#step2', main);
    const res = imp.results;
    const good = res ? res.filter((r) => !r.error).length : 0;
    host.innerHTML = html`
      ${isAdmin() && App.excel.isBackup(imp.wb) ? html`<section class="card notice"><h2>This is a full backup file</h2><p>Restoring <b>replaces all current data</b> with the contents of ${imp.name}. A copy of the current data is downloaded first.</p>${btn('Restore full backup', restoreBackup, 'danger')}</section>` : ''}
      <section class="card">
        <h2>2. Map columns</h2>
        <div class="form-grid">
          <label class="field"><span>Sheet</span><select id="sheet">${imp.wb.SheetNames.map((n) => html`<option ${n === imp.sheet ? raw('selected') : ''}>${n}</option>`)}</select></label>
          <label class="field"><span>What does it contain?</span><select id="type">${Object.entries(T).map(([k, t]) => html`<option value="${k}" ${k === imp.type ? raw('selected') : ''}>${t.label}</option>`)}</select></label>
        </div>
        <div class="form-grid map">${T[imp.type].fields.map((f) => html`<label class="field"><span>${f.label}${f.required ? ' *' : ''}</span><select data-map="${f.key}"><option value="-1">(not in file)</option>${imp.headers.map((h, i) => html`<option value="${i}" ${imp.mapping[f.key] === i ? raw('selected') : ''}>${h || `Column ${i + 1}`}</option>`)}</select></label>`)}</div>
        <p class="muted">${imp.rows.length} data rows found. Dates: YYYY-MM-DD, DD/MM/YYYY or Excel date cells.</p>
        <button type="button" class="primary" id="validate">Validate and preview</button>
      </section>
      ${res ? html`<section class="card"><h2>3. Preview</h2><p><span class="badge b-in">${good} valid</span> <span class="badge ${res.length - good ? 'b-warn' : ''}">${res.length - good} with errors</span></p><div id="prev"></div>
        <div class="actions">${good ? html`<button type="button" class="primary" id="commit">Import ${good} valid row(s)</button>` : ''}</div></section>` : ''}`.toString();

    $('#sheet', host).addEventListener('change', (e) => { chooseSheet(e.target.value); drawImport(main); });
    $('#type', host).addEventListener('change', (e) => { imp.type = e.target.value; imp.mapping = App.excel.guessMapping(imp.type, imp.headers); imp.results = null; drawImport(main); });
    $$('[data-map]', host).forEach((s) => s.addEventListener('change', () => { imp.mapping[s.dataset.map] = Number(s.value); imp.results = null; drawImport(main); }));
    $('#validate', host).addEventListener('click', () => {
      if (!imp.rows.length) return toast('The sheet has no data rows.', 'error');
      if (imp.rows.length > 5000) return toast('Import at most 5000 rows at a time.', 'error');
      imp.results = App.excel.preview(imp.type, imp.rows, imp.mapping);
      drawImport(main);
    });
    if (!res) return;
    const mapped = T[imp.type].fields.filter((f) => imp.mapping[f.key] >= 0);
    table($('#prev', host), {
      rows: res.slice().sort((a, b) => !!b.error - !!a.error).map((r) => Object.assign({ n: r.n, problem: r.error }, r.values)),
      pageSize: 15,
      columns: [{ label: 'Row', key: 'n', num: true }, { label: 'Result', render: (r) => (r.problem ? html`<span class="err">✕ ${r.problem}</span>` : '✓ OK') }, ...mapped.map((f) => ({ label: f.label, key: f.key }))],
    });
    const c = $('#commit', host);
    if (c) c.addEventListener('click', () => {
      try {
        const n = App.excel.commit(imp.type, App.excel.preview(imp.type, imp.rows, imp.mapping));
        imp = null;
        toast(`${n} row(s) imported.`);
        App.render();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function restoreBackup() {
    form({
      title: 'Restore full backup',
      submit: 'Replace all data',
      intro: 'All current records will be replaced. Your current data is downloaded as a safety copy first.',
      fields: [],
      onSubmit() {
        App.excel.download(`before-restore_${today()}.xlsx`);
        App.excel.restore(imp.wb);
        imp = null;
        return 'Backup restored.';
      },
    });
  }

  /* ---------- settings ---------- */
  function settings(main) {
    const items = Object.values(S.ITEMS).flat();
    const local = App.auth.mode() === 'local';
    main.innerHTML = html`
      ${head('Settings')}
      <section class="card">
        <h2>Excel archive and sync</h2>
        <p>Status: <b>${App.sync.state().text}</b></p>
        <p class="muted">${local ? 'Running in browser-only mode. Data stays on this device; export regularly. See README.md to connect a backend.' : 'Signed in against the server. Changes sync automatically.'}</p>
        <div class="actions">${btn('Export .xlsx', exportNow, 'primary')}${!local ? btn('Sync now', () => App.sync.pull()) : ''}</div>
      </section>
      <section class="card">
        <h2>Low-stock thresholds</h2>
        <form id="thresholds"><div class="form-grid tight">${items.map((i) => html`<label class="field"><span>${i}</span><input type="number" min="0" name="${i}" value="${S.threshold(i)}" ${isAdmin() ? '' : raw('disabled')}></label>`)}</div>
        ${isAdmin() ? html`<button type="submit" class="primary">Save thresholds</button>` : ''}</form>
      </section>
`.toString();
    $('#thresholds', main).addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        S.ops.setThresholds(Object.fromEntries(new FormData(e.target)));
        toast('Thresholds saved.');
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  /* ---------- users ---------- */
  const ROLE_LABEL = { admin: 'Admin (full access)', staff: 'HR / Staff', viewer: 'View only' };
  const ROLE_OPTIONS = [['staff', 'HR / Staff: add stock, issue, return, import'], ['viewer', 'View only: can see and export'], ['admin', 'Admin: everything, including users and delete']];

  function usersPage(main) {
    if (!isAdmin()) { main.innerHTML = html`${head('Manage Users')}<p>Only an admin can manage users.</p>`.toString(); return; }
    const local = App.auth.mode() === 'local';
    main.innerHTML = html`
      ${head('Manage Users', btn('➕ Add User', () => userForm(), 'primary'))}
      ${local ? html`<div class="card notice"><b>Browser-only mode:</b> accounts made here work only on this computer and this browser. To give your team access from their own computers, first set up server login and the data backend (see README.md, section 7), then add them here.</div>` : ''}
      <section class="card"><h2>Users</h2><div id="t"><p class="muted">Loading…</p></div></section>
      <section class="card"><h2>What each role can do</h2><ul class="plain">
        <li><b>Admin</b><span>Everything: users, delete records, restore backup, thresholds</span></li>
        <li><b>HR / Staff</b><span>Add stock, issue, return, transfer, employees, import</span></li>
        <li><b>View only</b><span>See and export. No changes</span></li>
      </ul></section>`.toString();
    App.auth.listUsers().then((list) => {
      const host = $('#t', main);
      if (!host) return;
      table(host, {
        key: 'users',
        rows: list.map((x) => Object.assign({ roleName: ROLE_LABEL[x.role], status: x.active ? 'Active' : 'Blocked' }, x)),
        columns: [
          { label: 'Name', key: 'name' },
          { label: 'User ID', key: 'username' },
          { label: 'Role', key: 'roleName' },
          { label: 'Status', render: (x) => html`<span class="badge ${x.active ? 'b-in' : 'b-warn'}">${x.status}</span>` },
          {
            label: '',
            render(x) {
              if (x.username === App.auth.user().username) return html`<small class="muted">You</small>`;
              if (x.fixed) return html`<small class="muted">Set on Vercel</small>`;
              return html`<span class="row-actions">${btn('Edit', () => userForm(x))}${btn('Remove', () => removeUser(x), 'danger')}</span>`;
            },
          },
        ],
      });
    }).catch((e) => {
      const host = $('#t', main);
      if (host) host.innerHTML = html`<p class="err">${e.message}</p>`.toString();
    });
  }

  function userForm(user) {
    form({
      title: user ? `Edit ${user.username}` : 'Add user',
      submit: user ? 'Save' : 'Create user',
      fields: [
        { name: 'name', label: 'Full name', required: true, value: user && user.name },
        ...(user ? [] : [{ name: 'username', label: 'User ID (for sign in)', required: true, placeholder: 'e.g. hr.manager' }]),
        { name: 'role', label: 'Role', type: 'select', options: ROLE_OPTIONS, value: user ? user.role : 'staff', wide: true },
        { name: 'password', label: user ? 'New password (leave blank to keep)' : 'Password (8+ characters)', type: 'password', required: !user },
        ...(user ? [{ name: 'active', label: 'Active (untick to block sign in)', type: 'checkbox', value: user.active }] : []),
      ],
      async onSubmit(v) {
        await App.auth.changeUser({ action: user ? 'update' : 'add', username: user ? user.username : v.username.trim(), name: v.name.trim(), role: v.role, password: v.password, active: v.active });
        App.render();
        return user ? 'User updated.' : 'User created. Share the User ID and password with them privately.';
      },
    });
  }

  function removeUser(user) {
    form({
      title: 'Remove user',
      submit: 'Remove',
      intro: `${user.name} (${user.username}) will no longer be able to sign in. Their past actions stay in the audit trail.`,
      fields: [],
      async onSubmit() {
        await App.auth.changeUser({ action: 'remove', username: user.username });
        App.render();
        return 'User removed.';
      },
    });
  }

  function exportNow() {
    try { App.excel.download(); } catch (e) { toast(e.message, 'error'); }
  }

  function loadSample() {
    try {
      App.sample();
      toast('Sample data loaded.');
    } catch (e) { toast(e.message, 'error'); }
  }

  const PAGES = { dashboard, sims, kits, assets, employees, employee, log, import: importPage, settings, users: usersPage };

  App.views = {
    show(main, page, arg) {
      handlers = [];
      (PAGES[page] || dashboard)(main, arg);
    },
    run,
    exportNow,
  };
})();
