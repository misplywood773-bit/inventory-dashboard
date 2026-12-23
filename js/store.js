/* Data model, persistence and every inventory operation. No DOM code here. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});

  const SCHEMA = {
    sim_inventory: ['sim_number', 'mobile_number', 'operator', 'batch_id', 'received_date', 'status', 'employee_id', 'allocated_date', 'remarks'],
    sales_kit_stock: ['receipt_id', 'item', 'variant', 'quantity', 'received_date', 'remarks'],
    head_office_assets: ['asset_id', 'item', 'asset_tag', 'serial_number', 'brand_model', 'quantity', 'status', 'employee_id', 'received_date', 'allocated_date', 'bundle_id', 'remarks'],
    allocations_log: ['log_id', 'timestamp', 'action', 'category', 'item', 'variant', 'ref_id', 'ref_label', 'quantity', 'employee_id', 'from_employee_id', 'department', 'designation', 'date', 'remarks', 'admin'],
    employees: ['employee_id', 'name', 'department', 'designation', 'status'],
    stock_thresholds: ['item', 'threshold'],
  };
  const ITEMS = {
    SIM: ['SIM'],
    SALES_KIT: ['Shirt', 'Kit', 'File', 'Bag'],
    HO_ASSET: ['Laptop', 'Phone', 'Laptop Charger', 'Phone Charger', 'Calculator', 'Diary', 'Bottle', 'System', 'Monitor', 'CPU', 'UPS', 'Keyboard', 'Mouse'],
  };
  const CATEGORY_LABEL = { SIM: 'SIM Cards', SALES_KIT: 'Sales Team Kit', HO_ASSET: 'Head Office Assets' };
  const SYSTEM_PARTS = ['Monitor', 'CPU', 'UPS', 'Keyboard', 'Mouse'];
  const SERIAL_ITEMS = ['Laptop', 'Phone', 'System', 'Monitor', 'CPU', 'UPS', 'Keyboard', 'Mouse'];
  const DEFAULT_THRESHOLD = 5;
  const NUMERIC = ['quantity', 'threshold'];
  const KEY = 'inv.db.v1';
  const META = 'inv.meta.v1';

  const emptyDb = () => Object.fromEntries(Object.keys(SCHEMA).map((k) => [k, []]));

  /* ---------- helpers ---------- */
  const clean = (v) => String(v == null ? '' : v).trim();
  const lower = (v) => clean(v).toLowerCase();
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  let seq = 0;
  const uid = (p) => `${p}-${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  const categoryOf = (item) => Object.keys(ITEMS).find((c) => ITEMS[c].includes(item));
  const canonicalItem = (name) => {
    const n = lower(name).replace(/[\s_-]+/g, ' ');
    const all = Object.values(ITEMS).flat();
    return all.find((i) => i.toLowerCase() === n) || all.find((i) => i.toLowerCase() + 's' === n) || null;
  };
  const fail = (msg) => { throw new Error(msg); };
  const posInt = (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 100000) fail('Quantity must be a whole number between 1 and 100000.');
    return n;
  };
  const isoDate = (v) => {
    const s = clean(v) || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) fail(`Invalid date "${s}".`);
    return s;
  };

  function normalise(raw) {
    const db = emptyDb();
    for (const [sheet, cols] of Object.entries(SCHEMA)) {
      db[sheet] = ((raw && raw[sheet]) || []).map((r) => {
        const o = {};
        for (const c of cols) o[c] = NUMERIC.includes(c) ? Number(r[c]) || 0 : clean(r[c]);
        return o;
      });
    }
    return db;
  }

  /* ---------- persistence ---------- */
  const listeners = [];
  let db = emptyDb();
  let meta = { dirty: false, revision: 0, baseVersion: null };

  function load() {
    try {
      db = normalise(JSON.parse(localStorage.getItem(KEY) || '{}'));
      meta = Object.assign({ dirty: false, revision: 0, baseVersion: null }, JSON.parse(localStorage.getItem(META) || '{}'));
    } catch (e) {
      console.error('Stored data is unreadable', e);
      // Keep a copy so nothing is lost, then start empty.
      localStorage.setItem(KEY + '.corrupt', localStorage.getItem(KEY) || '');
    }
  }
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
      localStorage.setItem(META, JSON.stringify(meta));
    } catch (e) {
      fail('Browser storage is full or blocked, so the change was not saved. Export a backup first.');
    }
  }
  const emit = (reason) => listeners.forEach((f) => f(reason));

  /** Run a mutation on a copy of the data; it is saved only if nothing throws. */
  function tx(fn, opts = {}) {
    if (!App.auth || !App.auth.canWrite()) fail('Your role is read-only.');
    const before = db;
    const draft = JSON.parse(JSON.stringify(db));
    const result = fn(draft);
    const prevMeta = Object.assign({}, meta);
    db = draft;
    meta.dirty = true;
    meta.revision++;
    try { persist(); } catch (e) { db = before; meta = prevMeta; throw e; }
    if (!opts.silent) emit('change');
    return result;
  }

  /* ---------- selectors ---------- */
  const vkey = (item, variant) => `${item}|${lower(variant)}`;
  const isUnit = (row) => !!(row.asset_tag || row.serial_number);

  function employee(id, d = db) { return d.employees.find((e) => lower(e.employee_id) === lower(id)); }

  /** Bulk (non-serialised) quantities held: Map "empId|item|variant" -> holding */
  function bulkHoldings(d = db) {
    const map = new Map();
    const add = (empId, l, q) => {
      const k = `${lower(empId)}|${vkey(l.item, l.variant)}`;
      const h = map.get(k) || { category: l.category, item: l.item, variant: l.variant, employee_id: empId, ref_id: '', ref_label: '', quantity: 0, date: '' };
      h.quantity += q;
      if (q > 0) h.date = l.date;
      map.set(k, h);
    };
    for (const l of d.allocations_log) {
      if (l.ref_id || l.category === 'SIM') continue;
      if (l.action === 'ALLOCATE') add(l.employee_id, l, l.quantity);
      else if (l.action === 'RETURN') add(l.employee_id, l, -l.quantity);
      else if (l.action === 'TRANSFER') { add(l.from_employee_id, l, -l.quantity); add(l.employee_id, l, l.quantity); }
    }
    for (const [k, h] of map) if (h.quantity <= 0) map.delete(k);
    return map;
  }

  /** Everything currently held, one entry per serialised unit / SIM or per bulk item. */
  function allHoldings(d = db) {
    const out = [];
    for (const s of d.sim_inventory) {
      if (s.status === 'Allocated') out.push({ category: 'SIM', item: 'SIM', variant: '', employee_id: s.employee_id, ref_id: s.sim_number, ref_label: s.mobile_number ? `${s.sim_number} (${s.mobile_number})` : s.sim_number, quantity: 1, date: s.allocated_date });
    }
    for (const a of d.head_office_assets) {
      if (isUnit(a) && a.status === 'Allocated') out.push({ category: 'HO_ASSET', item: a.item, variant: '', employee_id: a.employee_id, ref_id: a.asset_id, ref_label: assetLabel(a), quantity: 1, date: a.allocated_date, bundle_id: a.bundle_id });
    }
    return out.concat([...bulkHoldings(d).values()]);
  }
  const holdings = (empId, d = db) => allHoldings(d).filter((h) => lower(h.employee_id) === lower(empId));
  const assetLabel = (a) => [a.asset_tag, a.serial_number && `S/N ${a.serial_number}`, a.brand_model].filter(Boolean).join(' · ');

  /** Per item + variant: received / available / allocated. */
  function stock(d = db) {
    const map = new Map();
    const row = (category, item, variant) => {
      const k = vkey(item, variant);
      if (!map.has(k)) map.set(k, { category, item, variant: variant || '', received: 0, allocated: 0, available: 0 });
      return map.get(k);
    };
    for (const s of d.sim_inventory) {
      const r = row('SIM', 'SIM', '');
      r.received++;
      if (s.status === 'Allocated') r.allocated++;
    }
    for (const k of d.sales_kit_stock) row('SALES_KIT', k.item, k.variant).received += k.quantity;
    for (const a of d.head_office_assets) {
      const r = row('HO_ASSET', a.item, '');
      r.received += a.quantity;
      if (isUnit(a) && a.status === 'Allocated') r.allocated++;
    }
    for (const h of bulkHoldings(d).values()) row(h.category, h.item, h.variant).allocated += h.quantity;
    for (const r of map.values()) r.available = r.received - r.allocated;
    return [...map.values()];
  }

  /** Per item (variants summed), in catalogue order. */
  function stockByItem(category, d = db) {
    const rows = stock(d);
    return (category ? ITEMS[category] : Object.values(ITEMS).flat()).map((item) => {
      const mine = rows.filter((r) => r.item === item);
      const sum = (f) => mine.reduce((t, r) => t + r[f], 0);
      return { category: categoryOf(item), item, received: sum('received'), available: sum('available'), allocated: sum('allocated'), variants: mine };
    });
  }
  const threshold = (item, d = db) => {
    const t = d.stock_thresholds.find((r) => r.item === item);
    return t ? t.threshold : DEFAULT_THRESHOLD;
  };
  // Only items that have been stocked at least once can raise an alert.
  const lowStock = (d = db) => stockByItem(null, d).filter((r) => r.received > 0 && r.available <= threshold(r.item, d));

  /** Rows where more was issued than received. Serialised units cannot cover a bulk shortfall. */
  const overIssued = (d) => stock(d).filter((r) => {
    const freeUnits = r.category === 'HO_ASSET' ? d.head_office_assets.filter((a) => a.item === r.item && isUnit(a) && a.status !== 'Allocated').length : 0;
    return r.available - freeUnits < 0;
  });

  /* ---------- mutation primitives (operate on a draft) ---------- */
  function addLog(d, entry) {
    const row = {};
    for (const c of SCHEMA.allocations_log) row[c] = entry[c] == null ? '' : entry[c];
    row.log_id = uid('LOG');
    row.timestamp = entry.timestamp || new Date().toISOString();
    row.quantity = entry.quantity || 1;
    row.date = entry.date || today();
    row.admin = (App.auth && App.auth.user() && App.auth.user().username) || 'system';
    d.allocations_log.push(row);
  }

  function ensureEmployee(d, input) {
    const id = clean(input.employee_id);
    if (!id) fail('Employee ID is required.');
    let e = employee(id, d);
    if (e) {
      if (e.status === 'Inactive') fail(`${e.name} (${e.employee_id}) is inactive and cannot receive items.`);
      for (const f of ['name', 'department', 'designation']) if (clean(input[f])) e[f] = clean(input[f]);
    } else {
      e = { employee_id: id, name: clean(input.name), department: clean(input.department), designation: clean(input.designation), status: 'Active' };
      d.employees.push(e);
    }
    if (!e.name || !e.department || !e.designation) fail(`Name, department and designation are required for employee ${id}.`);
    return e;
  }

  const simBy = (d, n) => d.sim_inventory.find((s) => s.sim_number === clean(n));
  const assetBy = (d, id) => d.head_office_assets.find((a) => a.asset_id === id);

  function allocateLine(d, emp, line, date, remarks, bundle, extra) {
    const base = Object.assign({ action: 'ALLOCATE', category: line.category, item: line.item, variant: line.variant || '', employee_id: emp.employee_id, department: emp.department, designation: emp.designation, date, remarks }, extra);
    if (line.category === 'SIM') {
      const s = simBy(d, line.ref_id) || fail(`SIM ${line.ref_id} was not found.`);
      if (s.status === 'Allocated') fail(`SIM ${s.sim_number} is already allocated to ${s.employee_id}.`);
      Object.assign(s, { status: 'Allocated', employee_id: emp.employee_id, allocated_date: date });
      addLog(d, Object.assign(base, { ref_id: s.sim_number, ref_label: s.sim_number, quantity: 1 }));
    } else if (line.ref_id) {
      const a = assetBy(d, line.ref_id) || fail('Asset was not found.');
      if (a.status === 'Allocated') fail(`${a.item} ${assetLabel(a)} is already allocated to ${a.employee_id}.`);
      Object.assign(a, { status: 'Allocated', employee_id: emp.employee_id, allocated_date: date, bundle_id: bundle || '' });
      addLog(d, Object.assign(base, { item: a.item, ref_id: a.asset_id, ref_label: assetLabel(a), quantity: 1 }));
    } else {
      const qty = posInt(line.quantity);
      const rows = stock(d).filter((r) => r.item === line.item && lower(r.variant) === lower(line.variant));
      // Serialised units must be picked individually, so they are not part of bulk availability.
      const freeUnits = d.head_office_assets.filter((a) => a.item === line.item && isUnit(a) && a.status !== 'Allocated').length;
      const free = rows.reduce((t, r) => t + r.available, 0) - freeUnits;
      if (qty > free) fail(`Only ${Math.max(free, 0)} ${line.item}${line.variant ? ` (${line.variant})` : ''} available in bulk stock; ${qty} requested.`);
      addLog(d, Object.assign(base, { variant: rows[0].variant, quantity: qty }));
    }
  }

  /* ---------- public operations ---------- */
  const ops = {
    addSimBatch({ sims, operator, batch_id, received_date, remarks }) {
      return tx((d) => {
        if (!sims || !sims.length) fail('Enter at least one SIM number.');
        const batch = clean(batch_id) || uid('BATCH');
        const date = isoDate(received_date);
        const seen = new Set(d.sim_inventory.map((s) => s.sim_number));
        for (const s of sims) {
          const n = clean(s.sim_number).replace(/\s+/g, '');
          if (!/^[A-Za-z0-9+-]{6,25}$/.test(n)) fail(`"${s.sim_number}" is not a valid SIM number / ICCID (6-25 characters).`);
          if (seen.has(n)) fail(`SIM ${n} already exists or is listed twice.`);
          seen.add(n);
          d.sim_inventory.push({ sim_number: n, mobile_number: clean(s.mobile_number), operator: clean(operator), batch_id: batch, received_date: date, status: 'In Stock', employee_id: '', allocated_date: '', remarks: clean(remarks) });
        }
        addLog(d, { action: 'STOCK_IN', category: 'SIM', item: 'SIM', ref_label: batch, quantity: sims.length, date, remarks });
        return sims.length;
      });
    },

    receiveKit({ item, variant, quantity, received_date, remarks }) {
      return tx((d) => {
        if (!ITEMS.SALES_KIT.includes(item)) fail('Choose a sales kit item.');
        const qty = posInt(quantity);
        const date = isoDate(received_date);
        d.sales_kit_stock.push({ receipt_id: uid('RCV'), item, variant: clean(variant).toUpperCase(), quantity: qty, received_date: date, remarks: clean(remarks) });
        addLog(d, { action: 'STOCK_IN', category: 'SALES_KIT', item, variant: clean(variant).toUpperCase(), quantity: qty, date, remarks });
      });
    },

    /** units: [{asset_tag, serial_number}] for serialised stock, otherwise a bulk quantity. */
    receiveAsset({ item, quantity, individual, units, brand_model, received_date, remarks }) {
      return tx((d) => {
        if (!ITEMS.HO_ASSET.includes(item)) fail('Choose an asset type.');
        const date = isoDate(received_date);
        const base = { item, brand_model: clean(brand_model), status: 'In Stock', employee_id: '', received_date: date, allocated_date: '', bundle_id: '', remarks: clean(remarks) };
        let count;
        if (individual) {
          count = posInt(quantity);
          const list = units || [];
          if (list.length > count) fail(`You listed ${list.length} serials but the quantity is ${count}.`);
          const tags = new Set(d.head_office_assets.map((a) => lower(a.asset_tag)).filter(Boolean));
          const serials = new Set(d.head_office_assets.filter((a) => a.item === item).map((a) => lower(a.serial_number)).filter(Boolean));
          const prefix = item.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
          let next = 1;
          for (let i = 0; i < count; i++) {
            const u = list[i] || {};
            let tag = clean(u.asset_tag);
            const sn = clean(u.serial_number);
            if (tag && tags.has(tag.toLowerCase())) fail(`Asset tag ${tag} already exists.`);
            if (sn && serials.has(sn.toLowerCase())) fail(`Serial number ${sn} already exists for ${item}.`);
            while (!tag) {
              const t = `${prefix}-${String(next++).padStart(4, '0')}`;
              if (!tags.has(t.toLowerCase())) tag = t;
            }
            tags.add(tag.toLowerCase());
            if (sn) serials.add(sn.toLowerCase());
            d.head_office_assets.push(Object.assign({}, base, { asset_id: uid('AST'), asset_tag: tag, serial_number: sn, quantity: 1 }));
          }
        } else {
          count = posInt(quantity);
          d.head_office_assets.push(Object.assign({}, base, { asset_id: uid('LOT'), asset_tag: '', serial_number: '', quantity: count }));
        }
        addLog(d, { action: 'STOCK_IN', category: 'HO_ASSET', item, quantity: count, date, remarks });
        return count;
      });
    },

    allocate({ employee: who, lines, date, remarks, bundle_id }) {
      return tx((d) => {
        if (!lines || !lines.length) fail('Select at least one item to issue.');
        const emp = ensureEmployee(d, who);
        const day = isoDate(date);
        for (const line of lines) allocateLine(d, emp, line, day, clean(remarks), clean(bundle_id));
      });
    },

    /** holding: an entry from holdings(). Omit `to` to return to stock. */
    move({ holding, to, quantity, date, remarks }) {
      return tx((d) => {
        const day = isoDate(date);
        const current = holdings(holding.employee_id, d).find((h) => h.item === holding.item && h.ref_id === holding.ref_id && lower(h.variant) === lower(holding.variant))
          || fail('This item is no longer held by that employee. Refresh and try again.');
        const qty = current.ref_id ? 1 : posInt(quantity);
        if (qty > current.quantity) fail(`Only ${current.quantity} held.`);
        let emp = null;
        if (to) {
          emp = ensureEmployee(d, to);
          if (lower(emp.employee_id) === lower(current.employee_id)) fail('Choose a different employee to transfer to.');
        }
        const from = employee(current.employee_id, d) || {};
        if (current.ref_id) {
          const row = current.category === 'SIM' ? simBy(d, current.ref_id) : assetBy(d, current.ref_id);
          Object.assign(row, emp
            ? { employee_id: emp.employee_id, allocated_date: day }
            : { status: 'In Stock', employee_id: '', allocated_date: '' });
          if (current.category === 'HO_ASSET') row.bundle_id = '';
        }
        const who = emp || from;
        addLog(d, {
          action: emp ? 'TRANSFER' : 'RETURN', category: current.category, item: current.item, variant: current.variant,
          ref_id: current.ref_id, ref_label: current.ref_label, quantity: qty,
          employee_id: emp ? emp.employee_id : current.employee_id,
          from_employee_id: emp ? current.employee_id : '',
          department: who.department, designation: who.designation, date: day, remarks: clean(remarks),
        });
      });
    },

    /** Delete a wrongly entered stock row. kind: sim | kit | asset */
    removeStock(kind, id) {
      if (!App.auth.isAdmin()) fail('Only an admin can delete records.');
      return tx((d) => {
        const [sheet, key] = { sim: ['sim_inventory', 'sim_number'], kit: ['sales_kit_stock', 'receipt_id'], asset: ['head_office_assets', 'asset_id'] }[kind];
        const i = d[sheet].findIndex((r) => r[key] === id);
        if (i < 0) fail('Record not found.');
        const row = d[sheet][i];
        if (row.status === 'Allocated') fail('Return the item to stock before deleting it.');
        d[sheet].splice(i, 1);
        if (overIssued(d).length) fail('Cannot delete: some of this stock has already been issued.');
        const item = kind === 'sim' ? 'SIM' : row.item;
        addLog(d, { action: 'DELETE', category: categoryOf(item), item, variant: row.variant, ref_label: row.sim_number || row.asset_tag || id, quantity: row.quantity || 1, remarks: 'Stock record deleted' });
      });
    },

    saveEmployee(input) {
      return tx((d) => {
        const e = {};
        for (const c of SCHEMA.employees) e[c] = clean(input[c]);
        if (!e.employee_id || !e.name || !e.department || !e.designation) fail('All employee fields are required.');
        e.status = e.status || 'Active';
        const i = d.employees.findIndex((x) => lower(x.employee_id) === lower(e.employee_id));
        if (input.isNew && i >= 0) fail(`Employee ${e.employee_id} already exists.`);
        if (i >= 0) d.employees[i] = Object.assign(e, { employee_id: d.employees[i].employee_id });
        else d.employees.push(e);
      });
    },

    setThresholds(values) {
      if (!App.auth.isAdmin()) fail('Only an admin can change thresholds.');
      return tx((d) => {
        d.stock_thresholds = Object.entries(values).map(([item, t]) => {
          const n = Number(t);
          if (!Number.isInteger(n) || n < 0) fail(`Threshold for ${item} must be 0 or more.`);
          return { item, threshold: n };
        });
      });
    },
  };

  /** Consistency check used before a restore replaces the data. */
  function problems(d) {
    const out = [];
    const dup = (rows, key, label) => {
      const seen = new Set();
      for (const r of rows) {
        const k = lower(r[key]);
        if (!k) out.push(`${label}: a row is missing ${key}.`);
        else if (seen.has(k)) out.push(`${label}: duplicate ${key} ${r[key]}.`);
        seen.add(k);
      }
    };
    dup(d.sim_inventory, 'sim_number', 'sim_inventory');
    dup(d.head_office_assets, 'asset_id', 'head_office_assets');
    dup(d.employees, 'employee_id', 'employees');
    for (const r of d.sales_kit_stock) if (!ITEMS.SALES_KIT.includes(r.item)) out.push(`sales_kit_stock: unknown item "${r.item}".`);
    for (const r of d.head_office_assets) if (!ITEMS.HO_ASSET.includes(r.item)) out.push(`head_office_assets: unknown item "${r.item}".`);
    for (const r of overIssued(d)) out.push(`${r.item} ${r.variant}: more issued than received.`);
    return out.slice(0, 10);
  }

  App.store = {
    SCHEMA, ITEMS, CATEGORY_LABEL, SYSTEM_PARTS, SERIAL_ITEMS, DEFAULT_THRESHOLD,
    ops, tx, load, normalise, emptyDb, problems,
    helpers: { clean, lower, today, uid, categoryOf, canonicalItem, assetLabel, isUnit, isoDate },
    db: () => db,
    meta: () => Object.assign({}, meta),
    employee, holdings, allHoldings, stock, stockByItem, lowStock, threshold,
    ensureEmployee, allocateLine, addLog,
    onChange: (f) => listeners.push(f),
    /** Used by sync and restore: replace all data. */
    replace(raw, { version = meta.baseVersion, dirty = false } = {}) {
      db = normalise(raw);
      meta = { dirty, revision: meta.revision + 1, baseVersion: version };
      persist();
      emit(dirty ? 'change' : 'replace');
    },
    markSynced(version, revision) {
      meta.baseVersion = version;
      if (meta.revision === revision) meta.dirty = false;
      persist();
    },
    setBaseVersion(version) { meta.baseVersion = version; persist(); },
  };
  load();
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === META) { load(); emit('replace'); } });
})();
