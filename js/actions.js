/* Dialogs for stock-in, issue, return, transfer and employee editing. */
(function () {
  'use strict';
  const App = window.App;
  const S = App.store;
  const { form, $ } = App.ui;
  const { today, clean, assetLabel, isUnit } = S.helpers;

  const dateField = (name, label) => ({ name, label, type: 'date', value: today(), required: true });
  const remarks = { name: 'remarks', label: 'Remarks', wide: true };

  /* Employee picker: typing a known ID fills the other three fields. */
  const employeeFields = (value = '') => {
    const e = value ? S.employee(value) || {} : {};
    const uniq = (k) => [...new Set(S.db().employees.map((x) => x[k]).filter(Boolean))].map((v) => [v, '']);
    return [
      { name: 'employee_id', label: 'Employee ID', required: true, value, list: S.db().employees.filter((x) => x.status !== 'Inactive').map((x) => [x.employee_id, x.name]) },
      { name: 'name', label: 'Employee name', required: true, value: e.name },
      { name: 'department', label: 'Department', required: true, value: e.department, list: uniq('department') },
      { name: 'designation', label: 'Designation', required: true, value: e.designation, list: uniq('designation') },
    ];
  };
  const wireEmployee = (el) => {
    el.elements.namedItem('employee_id').addEventListener('input', () => {
      const e = S.employee(el.elements.namedItem('employee_id').value);
      for (const k of ['name', 'department', 'designation']) {
        if (e) { el.elements.namedItem(k).value = e[k]; el.dataset.filled = '1'; }
        else if (el.dataset.filled) el.elements.namedItem(k).value = '';
      }
      if (!e) delete el.dataset.filled;
    });
  };
  const who = (v) => ({ employee_id: v.employee_id, name: v.name, department: v.department, designation: v.designation });

  function addSims() {
    form({
      title: 'Add incoming SIM batch',
      submit: 'Add to stock',
      fields: [
        { name: 'operator', label: 'Operator', list: [['Airtel', ''], ['Jio', ''], ['Vi', ''], ['BSNL', '']] },
        { name: 'batch_id', label: 'Batch ID', placeholder: 'Auto if blank' },
        dateField('received_date', 'Received date'),
        { name: 'expected', label: 'Expected count', type: 'number', min: 1, hint: 'Optional check against the list below' },
        { name: 'numbers', label: 'SIM numbers / ICCIDs', type: 'textarea', rows: 8, required: true, wide: true, placeholder: 'One per line. Optionally add the mobile number after a comma:\n8991000000000000001, 9800000001', hint: 'A barcode scanner that sends Enter works here.' },
        remarks,
      ],
      onSubmit(v) {
        const sims = v.numbers.split(/\r?\n/).map(clean).filter(Boolean).map((line) => {
          const [sim_number, mobile_number] = line.split(/[,;\t]/);
          return { sim_number, mobile_number };
        });
        if (v.expected && Number(v.expected) !== sims.length) throw new Error(`Expected ${v.expected} SIMs but ${sims.length} are listed.`);
        const n = S.ops.addSimBatch(Object.assign({ sims }, v));
        return `${n} SIM(s) added to stock.`;
      },
    });
  }

  function receiveKit() {
    form({
      title: 'Receive sales kit stock',
      submit: 'Add to stock',
      fields: [
        { name: 'item', label: 'Item', type: 'select', options: S.ITEMS.SALES_KIT, required: true },
        { name: 'variant', label: 'Size / variant', placeholder: 'e.g. M, L, XL (optional)' },
        { name: 'quantity', label: 'Quantity received', type: 'number', min: 1, required: true },
        dateField('received_date', 'Received date'),
        remarks,
      ],
      onSubmit(v) {
        S.ops.receiveKit(v);
        return `${v.quantity} ${v.item} added to stock.`;
      },
    });
  }

  function receiveAsset() {
    form({
      title: 'Add head office asset stock',
      submit: 'Add to stock',
      fields: [
        { name: 'item', label: 'Item type', type: 'select', options: S.ITEMS.HO_ASSET, required: true },
        { name: 'quantity', label: 'Quantity', type: 'number', min: 1, value: 1, required: true },
        { name: 'brand_model', label: 'Brand / model' },
        dateField('received_date', 'Received date'),
        { name: 'individual', label: 'Track each unit individually (serial / asset tag)', type: 'checkbox', value: true },
        { name: 'units', label: 'Serial numbers', type: 'textarea', rows: 5, wide: true, hint: 'One unit per line: "serial" or "asset-tag, serial". Missing asset tags are generated.' },
        remarks,
      ],
      onReady(el) {
        const sync = () => { el.elements.namedItem('units').disabled = !el.elements.namedItem('individual').checked; };
        el.elements.namedItem('item').addEventListener('change', () => { el.elements.namedItem('individual').checked = S.SERIAL_ITEMS.includes(el.elements.namedItem('item').value); sync(); });
        el.elements.namedItem('individual').addEventListener('change', sync);
      },
      onSubmit(v) {
        const units = v.individual ? v.units.split(/\r?\n/).map(clean).filter(Boolean).map((line) => {
          const p = line.split(/[,;\t]/).map(clean);
          return p.length > 1 ? { asset_tag: p[0], serial_number: p[1] } : { serial_number: p[0] };
        }) : [];
        const n = S.ops.receiveAsset(Object.assign({}, v, { units }));
        return `${n} × ${v.item} added to stock.`;
      },
    });
  }

  function issueSim(preselect) {
    const free = S.db().sim_inventory.filter((s) => s.status !== 'Allocated');
    form({
      title: 'Allocate SIM card',
      submit: 'Allocate',
      fields: [
        ...employeeFields(),
        dateField('date', 'Allocation date'),
        remarks,
        { name: 'sims', label: `Available SIMs (${free.length})`, type: 'checks', wide: true, options: free.map((s) => [s.sim_number, [s.sim_number, s.mobile_number, s.operator].filter(Boolean).join(' · ')]) },
      ],
      onReady(el) {
        wireEmployee(el);
        if (preselect) { const c = $(`input[name="sims"][value="${CSS.escape(preselect)}"]`, el); if (c) c.checked = true; }
      },
      onSubmit(v) {
        S.ops.allocate({ employee: who(v), date: v.date, remarks: v.remarks, lines: v.sims.map((n) => ({ category: 'SIM', item: 'SIM', ref_id: n })) });
        return `${v.sims.length} SIM(s) allocated to ${v.name}.`;
      },
    });
  }

  /** Bulk options: "item|variant" with the free count. */
  function bulkOptions(category) {
    const db = S.db();
    return S.stock().filter((r) => r.category === category).map((r) => {
      const units = db.head_office_assets.filter((a) => a.item === r.item && isUnit(a) && a.status !== 'Allocated').length;
      return Object.assign({}, r, { free: r.available - (category === 'HO_ASSET' ? units : 0) });
    }).filter((r) => r.free > 0).map((r) => [`${r.item}|${r.variant}`, `${r.item}${r.variant ? ` (${r.variant})` : ''}: ${r.free} available`]);
  }

  function issueKit() {
    const options = bulkOptions('SALES_KIT');
    if (!options.length) return App.ui.toast('No sales kit stock available. Receive stock first.', 'error');
    form({
      title: 'Issue sales kit items',
      submit: 'Issue',
      intro: 'Enter a quantity next to each item being handed over.',
      fields: [
        ...employeeFields(),
        dateField('date', 'Issue date'),
        remarks,
        ...options.map(([value, label], i) => ({ name: `q${i}`, label, type: 'number', min: 0, placeholder: '0' })),
      ],
      onReady: wireEmployee,
      onSubmit(v) {
        const lines = options.map(([value], i) => {
          const [item, variant] = value.split('|');
          return { category: 'SALES_KIT', item, variant, quantity: Number(v[`q${i}`] || 0) };
        }).filter((l) => l.quantity !== 0);
        S.ops.allocate({ employee: who(v), date: v.date, remarks: v.remarks, lines });
        return `Items issued to ${v.name}.`;
      },
    });
  }

  function issueAsset() {
    const units = S.db().head_office_assets.filter((a) => isUnit(a) && a.status !== 'Allocated');
    const bulk = bulkOptions('HO_ASSET');
    form({
      title: 'Allocate head office items',
      submit: 'Allocate',
      fields: [
        ...employeeFields(),
        dateField('date', 'Allocation date'),
        remarks,
        { name: 'units', label: `Serialised units (${units.length} in stock)`, type: 'checks', wide: true, options: units.map((a) => [a.asset_id, `${a.item} · ${assetLabel(a)}`]) },
        { name: 'bulk', label: 'Bulk item (no serial)', type: 'select', options: [['', 'None'], ...bulk] },
        { name: 'quantity', label: 'Bulk quantity', type: 'number', min: 1, value: 1 },
      ],
      onReady: wireEmployee,
      onSubmit(v) {
        const lines = v.units.map((id) => ({ category: 'HO_ASSET', item: S.db().head_office_assets.find((a) => a.asset_id === id).item, ref_id: id }));
        if (v.bulk) lines.push({ category: 'HO_ASSET', item: v.bulk.split('|')[0], variant: '', quantity: v.quantity });
        S.ops.allocate({ employee: who(v), date: v.date, remarks: v.remarks, lines });
        return `Items allocated to ${v.name}.`;
      },
    });
  }

  function issueWorkstation() {
    const free = (item) => S.db().head_office_assets.filter((a) => a.item === item && isUnit(a) && a.status !== 'Allocated');
    form({
      title: 'Assign workstation',
      submit: 'Assign',
      intro: 'Pick the components that make up this system. Leave any part as "None".',
      fields: [
        ...employeeFields(),
        { name: 'bundle_id', label: 'Workstation name', required: true, placeholder: 'e.g. WS-ACCOUNTS-01' },
        dateField('date', 'Allocation date'),
        ...S.SYSTEM_PARTS.map((p) => ({ name: p, label: `${p} (${free(p).length} free)`, type: 'select', options: [['', 'None'], ...free(p).map((a) => [a.asset_id, assetLabel(a)])] })),
        remarks,
      ],
      onReady: wireEmployee,
      onSubmit(v) {
        const lines = S.SYSTEM_PARTS.filter((p) => v[p]).map((p) => ({ category: 'HO_ASSET', item: p, ref_id: v[p] }));
        S.ops.allocate({ employee: who(v), date: v.date, remarks: v.remarks, bundle_id: v.bundle_id, lines });
        return `Workstation ${v.bundle_id} assigned to ${v.name}.`;
      },
    });
  }

  const holdingName = (h) => `${h.item}${h.variant ? ` (${h.variant})` : ''}${h.ref_label ? ` · ${h.ref_label}` : ''}`;
  const quantityField = (h) => (h.ref_id ? [] : [{ name: 'quantity', label: `Quantity (holds ${h.quantity})`, type: 'number', min: 1, value: h.quantity, required: true }]);

  function returnItem(h) {
    form({
      title: 'Return to stock',
      submit: 'Return',
      intro: `${holdingName(h)}, held by ${h.employee_id}`,
      fields: [...quantityField(h), dateField('date', 'Return date'), remarks],
      onSubmit(v) {
        S.ops.move({ holding: h, quantity: v.quantity, date: v.date, remarks: v.remarks });
        return 'Item returned to stock.';
      },
    });
  }

  function transferItem(h) {
    form({
      title: 'Transfer to another employee',
      submit: 'Transfer',
      intro: `${holdingName(h)}, currently with ${h.employee_id}`,
      fields: [...employeeFields(), ...quantityField(h), dateField('date', 'Transfer date'), remarks],
      onReady: wireEmployee,
      onSubmit(v) {
        S.ops.move({ holding: h, to: who(v), quantity: v.quantity, date: v.date, remarks: v.remarks });
        return `Transferred to ${v.name}.`;
      },
    });
  }

  function editEmployee(id) {
    const e = id ? S.employee(id) : {};
    form({
      title: id ? 'Edit employee' : 'Add employee',
      fields: [
        ...employeeFields(id || '').map((f) => Object.assign(f, { list: f.name === 'employee_id' ? null : f.list })),
        { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive'], value: e.status || 'Active' },
      ],
      onReady(el) { if (id) el.elements.namedItem('employee_id').readOnly = true; },
      onSubmit(v) {
        if (v.status === 'Inactive' && id && S.holdings(id).length) throw new Error('Return or transfer this employee\'s items before marking them inactive.');
        S.ops.saveEmployee(Object.assign({ isNew: !id }, v));
        return 'Employee saved.';
      },
    });
  }

  function removeStock(kind, id, label) {
    form({
      title: 'Delete stock record',
      submit: 'Delete',
      intro: `Delete ${label}? Use this only to correct a data-entry mistake. The deletion is recorded in the audit log.`,
      fields: [],
      onSubmit() {
        S.ops.removeStock(kind, id);
        return 'Record deleted.';
      },
    });
  }

  App.actions = { addSims, receiveKit, receiveAsset, issueSim, issueKit, issueAsset, issueWorkstation, returnItem, transferItem, editEmployee, removeStock };
})();
