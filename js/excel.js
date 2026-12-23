/* Excel / CSV export, backup restore, and mapped bulk import. Uses SheetJS (window.XLSX). */
(function () {
  'use strict';
  const App = window.App;
  const S = App.store;
  const { clean, lower, today, uid, categoryOf, canonicalItem, assetLabel, isUnit } = S.helpers;

  const lib = () => window.XLSX || (() => { throw new Error('The Excel library did not load. Check your internet connection and reload.'); })();

  function workbook(db = S.db()) {
    const X = lib();
    const wb = X.utils.book_new();
    for (const [sheet, cols] of Object.entries(S.SCHEMA)) {
      const ws = X.utils.aoa_to_sheet([cols, ...db[sheet].map((r) => cols.map((c) => r[c]))]);
      ws['!cols'] = cols.map((c) => ({ wch: Math.max(12, c.length + 2) }));
      X.utils.book_append_sheet(wb, ws, sheet);
    }
    return wb;
  }
  const download = (name) => lib().writeFile(workbook(), name || `inventory_${today()}.xlsx`);
  const toBase64 = (db) => lib().write(workbook(db), { type: 'base64', bookType: 'xlsx', compression: true });

  async function read(file) {
    const X = lib();
    if (file.size > 10 * 1024 * 1024) throw new Error('File is larger than 10 MB. Split it and import in parts.');
    // CSV is read as text with raw:true so long ICCIDs are not turned into rounded numbers.
    if (/\.csv$/i.test(file.name)) return X.read(await file.text(), { type: 'string', raw: true });
    return X.read(await file.arrayBuffer(), { type: 'array' });
  }
  const rowsOf = (wb, name) => lib().utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: false });

  const isBackup = (wb) => ['sim_inventory', 'sales_kit_stock', 'head_office_assets', 'allocations_log', 'employees'].every((n) => wb.SheetNames.includes(n));

  /** Turn a five-sheet backup (parsed workbook) back into the data model. */
  function fromWorkbook(wb) {
    const X = lib();
    const raw = {};
    for (const sheet of Object.keys(S.SCHEMA)) raw[sheet] = wb.Sheets[sheet] ? X.utils.sheet_to_json(wb.Sheets[sheet], { raw: true, defval: '' }) : [];
    return S.normalise(raw);
  }
  const fromBase64 = (b64) => fromWorkbook(lib().read(b64, { type: 'base64' }));

  /* ---------- cell conversion ---------- */
  function text(v, label) {
    if (typeof v === 'number' && Math.abs(v) >= 1e15) throw new Error(`${label} was stored as a number and lost digits. Format that column as Text in Excel.`);
    return clean(v);
  }
  function date(v) {
    if (v === '' || v == null) return '';
    const iso = (y, m, d) => {
      const t = new Date(Date.UTC(y, m - 1, d));
      if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) throw new Error(`Invalid date "${v}".`);
      return t.toISOString().slice(0, 10);
    };
    const s = clean(v);
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) return iso(+m[3], +m[2], +m[1]); // DD/MM/YYYY
    const n = Number(s);
    if (n > 20000 && n < 80000) return new Date(Math.round((Math.floor(n) - 25569) * 86400000)).toISOString().slice(0, 10); // Excel serial
    throw new Error(`Unrecognised date "${s}" (use YYYY-MM-DD or DD/MM/YYYY).`);
  }
  function qty(v, fallback) {
    if (clean(v) === '') return fallback;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 100000) throw new Error(`Invalid quantity "${v}".`);
    return n;
  }

  /* ---------- import types ---------- */
  const F = (key, label, required, aliases = []) => ({ key, label, required, aliases });
  const EMP = [
    F('employee_id', 'Employee ID', false, ['empid', 'emp id', 'employee code', 'emp code']),
    F('name', 'Employee name', false, ['employee name', 'emp name', 'name']),
    F('department', 'Department', false, ['dept']),
    F('designation', 'Designation', false, ['title', 'post']),
  ];
  const req = (fields, ...keys) => fields.map((f) => (keys.includes(f.key) ? Object.assign({}, f, { required: true }) : f));

  const TYPES = {
    employees: { label: 'Employees', fields: req(EMP, 'employee_id', 'name', 'department', 'designation') },
    sims: {
      label: 'SIM cards',
      fields: [F('sim_number', 'SIM number / ICCID', true, ['iccid', 'sim', 'sim no', 'sim number', 'serial']), F('mobile_number', 'Mobile number', false, ['mobile', 'phone number', 'msisdn']), F('operator', 'Operator', false, ['carrier', 'network']), F('batch_id', 'Batch ID', false, ['batch']), F('received_date', 'Received date', false, ['received', 'date']), ...EMP, F('allocated_date', 'Allocated date', false, ['issue date', 'issued on']), F('remarks', 'Remarks', false, ['note', 'notes', 'comment'])],
    },
    kits: {
      label: 'Sales kit stock received',
      fields: [F('item', 'Item (Shirt/Kit/File/Bag)', true, ['product', 'type']), F('variant', 'Variant / size', false, ['size']), F('quantity', 'Quantity', true, ['qty', 'count']), F('received_date', 'Received date', false, ['received', 'date']), F('remarks', 'Remarks', false, ['note', 'notes'])],
    },
    assets: {
      label: 'Head office assets',
      fields: [F('item', 'Item type', true, ['product', 'type', 'asset type']), F('serial_number', 'Serial number', false, ['serial', 'serial no', 'sn']), F('asset_tag', 'Asset tag', false, ['tag', 'asset no']), F('brand_model', 'Brand / model', false, ['model', 'brand']), F('quantity', 'Quantity (no serial)', false, ['qty', 'count']), F('received_date', 'Received date', false, ['received', 'date']), ...EMP, F('allocated_date', 'Allocated date', false, ['issue date', 'issued on']), F('remarks', 'Remarks', false, ['note', 'notes'])],
    },
    allocations: {
      label: 'Past allocations (import stock first)',
      fields: [F('item', 'Item', true, ['product', 'type']), F('ref', 'SIM number / asset tag / serial', false, ['iccid', 'sim number', 'asset tag', 'serial number', 'serial']), F('variant', 'Variant / size', false, ['size']), F('quantity', 'Quantity', false, ['qty', 'count']), ...req(EMP, 'employee_id'), F('allocated_date', 'Allocated date', false, ['date', 'issue date', 'issued on']), F('remarks', 'Remarks', false, ['note', 'notes'])],
    },
  };

  const norm = (s) => lower(s).replace(/[^a-z0-9]/g, '');
  function guessMapping(type, headers) {
    const used = new Set();
    const map = {};
    for (const f of TYPES[type].fields) {
      const names = [f.key, f.label, ...f.aliases].map(norm);
      let i = -1;
      for (const n of names) {
        i = headers.findIndex((h, j) => !used.has(j) && norm(h) === n);
        if (i >= 0) break;
      }
      map[f.key] = i;
      if (i >= 0) used.add(i);
    }
    return map;
  }

  /** Apply one row to a draft. Throws to reject the row. */
  function applyRow(d, type, r) {
    const emp = () => S.ensureEmployee(d, { employee_id: text(r.employee_id, 'Employee ID'), name: r.name, department: r.department, designation: r.designation });
    const remarks = clean(r.remarks);
    const imported = { remarks: remarks || 'Imported from file' };
    if (type === 'employees') {
      const id = text(r.employee_id, 'Employee ID');
      if (S.employee(id, d)) throw new Error(`Employee ${id} already exists.`);
      S.ensureEmployee(d, Object.assign({}, r, { employee_id: id }));
    } else if (type === 'sims') {
      const n = text(r.sim_number, 'SIM number').replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+-]{6,25}$/.test(n)) throw new Error('SIM number must be 6-25 letters or digits.');
      if (d.sim_inventory.some((s) => s.sim_number === n)) throw new Error(`SIM ${n} already exists.`);
      const received = date(r.received_date) || today();
      d.sim_inventory.push({ sim_number: n, mobile_number: text(r.mobile_number, 'Mobile number'), operator: clean(r.operator), batch_id: clean(r.batch_id) || 'IMPORT', received_date: received, status: 'In Stock', employee_id: '', allocated_date: '', remarks });
      if (clean(r.employee_id)) S.allocateLine(d, emp(), { category: 'SIM', item: 'SIM', ref_id: n }, date(r.allocated_date) || received, imported.remarks);
    } else if (type === 'kits') {
      const item = canonicalItem(r.item);
      if (categoryOf(item) !== 'SALES_KIT') throw new Error(`"${clean(r.item)}" is not a sales kit item.`);
      d.sales_kit_stock.push({ receipt_id: uid('RCV'), item, variant: clean(r.variant).toUpperCase(), quantity: qty(r.quantity), received_date: date(r.received_date) || today(), remarks });
    } else if (type === 'assets') {
      const item = canonicalItem(r.item);
      if (categoryOf(item) !== 'HO_ASSET') throw new Error(`"${clean(r.item)}" is not a head office asset type (SIMs use the SIM import).`);
      const tag = text(r.asset_tag, 'Asset tag');
      const sn = text(r.serial_number, 'Serial number');
      const n = qty(r.quantity, 1);
      if ((tag || sn) && n !== 1) throw new Error('A row with a serial number or asset tag must have quantity 1.');
      if (tag && d.head_office_assets.some((a) => lower(a.asset_tag) === lower(tag))) throw new Error(`Asset tag ${tag} already exists.`);
      if (sn && d.head_office_assets.some((a) => a.item === item && lower(a.serial_number) === lower(sn))) throw new Error(`Serial ${sn} already exists.`);
      const received = date(r.received_date) || today();
      const row = { asset_id: uid(tag || sn ? 'AST' : 'LOT'), item, asset_tag: tag, serial_number: sn, brand_model: clean(r.brand_model), quantity: n, status: 'In Stock', employee_id: '', received_date: received, allocated_date: '', bundle_id: '', remarks };
      d.head_office_assets.push(row);
      if (clean(r.employee_id)) {
        S.allocateLine(d, emp(), { category: 'HO_ASSET', item, ref_id: isUnit(row) ? row.asset_id : '', quantity: n }, date(r.allocated_date) || received, imported.remarks);
      }
    } else if (type === 'allocations') {
      const item = canonicalItem(r.item);
      if (!item) throw new Error(`Unknown item "${clean(r.item)}".`);
      const category = categoryOf(item);
      const ref = text(r.ref, 'Reference');
      const line = { category, item, variant: clean(r.variant), quantity: qty(r.quantity, 1), ref_id: '' };
      if (category === 'SIM') {
        if (!ref) throw new Error('A SIM allocation needs the SIM number.');
        line.ref_id = ref;
      } else if (ref) {
        const a = d.head_office_assets.find((x) => x.item === item && [x.asset_tag, x.serial_number].some((v) => v && lower(v) === lower(ref)));
        if (!a) throw new Error(`No ${item} with tag or serial ${ref} in stock.`);
        line.ref_id = a.asset_id;
      }
      S.allocateLine(d, emp(), line, date(r.allocated_date) || today(), imported.remarks);
    }
  }

  /** Dry run: returns [{n, values, error}] without changing anything. */
  function preview(type, rows, mapping) {
    let draft = JSON.parse(JSON.stringify(S.db()));
    return rows.map((cells, idx) => {
      const values = {};
      for (const f of TYPES[type].fields) values[f.key] = mapping[f.key] >= 0 ? cells[mapping[f.key]] : '';
      const missing = TYPES[type].fields.filter((f) => f.required && clean(values[f.key]) === '').map((f) => f.label);
      let error = missing.length ? `Missing ${missing.join(', ')}.` : '';
      if (!error) {
        // A rejected row must not leave partial changes behind, so snapshot the touched sheets.
        const sizes = Object.fromEntries(Object.keys(draft).map((k) => [k, draft[k].length]));
        const emp = JSON.stringify(draft.employees);
        try {
          applyRow(draft, type, values);
        } catch (e) {
          error = e.message;
          for (const k of Object.keys(draft)) draft[k].length = sizes[k];
          draft.employees = JSON.parse(emp);
        }
      }
      return { n: idx + 2, values, error };
    });
  }

  /** Commit the valid rows from a preview in one transaction. */
  function commit(type, results) {
    const good = results.filter((r) => !r.error);
    if (!good.length) throw new Error('There are no valid rows to import.');
    S.tx((d) => {
      for (const r of good) applyRow(d, type, r.values);
      S.addLog(d, { action: 'IMPORT', category: '', item: TYPES[type].label, quantity: good.length, remarks: `Bulk import of ${good.length} rows` });
    });
    return good.length;
  }

  function restore(wb) {
    if (!App.auth.isAdmin()) throw new Error('Only an admin can restore a backup.');
    const data = fromWorkbook(wb);
    const issues = S.problems(data);
    if (issues.length) throw new Error(`Backup not restored:\n${issues.join('\n')}`);
    S.replace(data, { dirty: true });
  }

  App.excel = { download, toBase64, fromBase64, read, rowsOf, isBackup, restore, TYPES, guessMapping, preview, commit, assetLabel };
})();
