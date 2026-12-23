const { store: S, excel: X } = window.App;
const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push(`PASS  ${name}`); }
  catch (e) { results.push(`FAIL  ${name}: ${e.message}`); }
};
const eq = (a, b, what = '') => { if (a !== b) throw new Error(`${what} expected ${b}, got ${a}`); };
const throws = (fn, part) => {
  try { fn(); } catch (e) { if (!e.message.includes(part)) throw new Error(`wrong error: ${e.message}`); return; }
  throw new Error(`expected an error containing "${part}"`);
};
window.App.auth.isAdmin = () => true;
const reset = () => S.replace(S.emptyDb(), { version: null });
const emp = (id) => ({ employee_id: id, name: `N ${id}`, department: 'Sales', designation: 'Exec' });
const item = (name) => S.stockByItem().find((r) => r.item === name);

await test('SIM batch, allocate, transfer, return', () => {
  reset();
  S.ops.addSimBatch({ sims: [{ sim_number: '8991000000000000001' }, { sim_number: '8991000000000000002' }] });
  throws(() => S.ops.addSimBatch({ sims: [{ sim_number: '8991000000000000001' }] }), 'already exists');
  S.ops.allocate({ employee: emp('E1'), lines: [{ category: 'SIM', item: 'SIM', ref_id: '8991000000000000001' }] });
  eq(item('SIM').available, 1);
  S.ops.move({ holding: S.holdings('E1')[0], to: emp('E2') });
  eq(S.holdings('E1').length, 0);
  eq(S.holdings('E2').length, 1);
  S.ops.move({ holding: S.holdings('E2')[0] });
  eq(item('SIM').available, 2);
});

await test('bulk stock cannot be over-issued, and failures change nothing', () => {
  reset();
  S.ops.receiveKit({ item: 'Shirt', variant: 'm', quantity: 5 });
  throws(() => S.ops.allocate({ employee: emp('E1'), lines: [{ category: 'SALES_KIT', item: 'Shirt', variant: 'M', quantity: 3 }, { category: 'SALES_KIT', item: 'Shirt', variant: 'M', quantity: 3 }] }), 'Only 2');
  eq(S.db().employees.length, 0, 'employees');
  S.ops.allocate({ employee: emp('E1'), lines: [{ category: 'SALES_KIT', item: 'Shirt', variant: 'M', quantity: 3 }] });
  S.ops.move({ holding: S.holdings('E1')[0], quantity: 1 });
  S.ops.move({ holding: S.holdings('E1')[0], quantity: 1, to: emp('E2') });
  eq(item('Shirt').allocated, 2);
  eq(item('Shirt').available, 3);
  throws(() => S.ops.removeStock('kit', S.db().sales_kit_stock[0].receipt_id), 'already been issued');
});

await test('serialised assets and workstation bundles', () => {
  reset();
  S.ops.receiveAsset({ item: 'CPU', quantity: 2, individual: true, units: [{ serial_number: 'A1' }] });
  throws(() => S.ops.receiveAsset({ item: 'CPU', quantity: 1, individual: true, units: [{ serial_number: 'a1' }] }), 'already exists');
  throws(() => S.ops.allocate({ employee: emp('E1'), lines: [{ category: 'HO_ASSET', item: 'CPU', quantity: 1 }] }), 'Only 0');
  const id = S.db().head_office_assets[0].asset_id;
  S.ops.allocate({ employee: emp('E1'), bundle_id: 'WS1', lines: [{ category: 'HO_ASSET', item: 'CPU', ref_id: id }] });
  eq(S.holdings('E1')[0].bundle_id, 'WS1');
  throws(() => S.ops.removeStock('asset', id), 'Return the item');
  eq(item('CPU').available, 1);
});

await test('an issued bulk lot cannot be deleted, even with spare serialised units', () => {
  reset();
  S.ops.receiveAsset({ item: 'Phone Charger', quantity: 5, individual: false });
  S.ops.receiveAsset({ item: 'Phone Charger', quantity: 5, individual: true });
  S.ops.allocate({ employee: emp('E1'), lines: [{ category: 'HO_ASSET', item: 'Phone Charger', quantity: 3 }] });
  throws(() => S.ops.removeStock('asset', S.db().head_office_assets[0].asset_id), 'already been issued');
});

await test('sample data loads and is consistent', () => {
  reset();
  window.App.sample();
  eq(S.problems(S.db()).length, 0, 'problems');
  eq(item('SIM').available, 9);
});

await test('xlsx export round-trips every record', () => {
  reset();
  window.App.sample();
  const before = JSON.stringify(S.normalise(S.db())); // same column order on both sides
  eq(JSON.stringify(X.fromBase64(X.toBase64(S.db()))), before, 'data');
});

await test('shipped template imports cleanly, sheet by sheet', async () => {
  reset();
  const blob = await (await fetch('../templates/inventory_import_template.xlsx')).blob();
  const wb = await X.read(new File([blob], 't.xlsx'));
  for (const [sheet, type] of [['employees', 'employees'], ['sims', 'sims'], ['sales_kit', 'kits'], ['assets', 'assets'], ['allocations', 'allocations']]) {
    const [headers, ...rows] = X.rowsOf(wb, sheet);
    const res = X.preview(type, rows, X.guessMapping(type, headers));
    eq(res.filter((r) => r.error).map((r) => r.error).join(' '), '', sheet);
    X.commit(type, res);
  }
  eq(S.holdings('EMP101').length, 3, 'holdings');
  eq(item('Bottle').available, 50);
});

await test('import preview rejects bad rows without side effects', async () => {
  reset();
  const csv = 'ICCID,Emp ID,Name,Dept,Designation,Received Date\n8991000000000000009,,,,,05/04/2025\n8991000000000000009,,,,,\n8991000000000000010,E9,,,,\n123,,,,,31/02/2025\n';
  const wb = await X.read(new File([csv], 'x.csv'));
  const [headers, ...rows] = X.rowsOf(wb, wb.SheetNames[0]);
  const res = X.preview('sims', rows, X.guessMapping('sims', headers));
  eq(res.filter((r) => !r.error).length, 1, 'valid rows');
  eq(S.db().sim_inventory.length, 0, 'preview must not save');
  X.commit('sims', res);
  eq(S.db().sim_inventory.length, 1);
  eq(S.db().sim_inventory[0].received_date, '2025-04-05');
  eq(S.db().employees.length, 0);
});

/* ---------- serverless functions, run in the browser with a fake GitHub ---------- */
window.process = { env: {} };
const { default: auth } = await import('../api/auth.js');
const { default: sync } = await import('../api/sync.js');
const call = async (handler, method, body, token) => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; } };
  await handler({ method, body, headers: { authorization: token ? `Bearer ${token}` : '' } }, res);
  return res;
};

await test('server auth and GitHub sync, including conflicts and roles', async () => {
  eq((await call(auth, 'GET')).body.configured, false, 'configured');
  eq((await call(sync, 'GET', null, 'x.y')).code, 401);
  const realFetch = window.fetch;
  let file = null;
  let n = 0;
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  window.fetch = async (url, opt = {}) => {
    if (url.includes('/branches/')) return reply(200, {});
    if (opt.method === 'PUT') { file = { sha: `s${++n}`, content: JSON.parse(opt.body).content }; return reply(200, { content: { sha: file.sha } }); }
    return file ? reply(200, file) : reply(404, {});
  };
  try {
    Object.assign(window.process.env, { AUTH_SECRET: 'x'.repeat(40), ADMIN_USERS: '[{"username":"a","password":"test-pass-1","role":"admin"},{"username":"v","password":"test-pass-2","role":"viewer"}]', GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r' });
    eq((await call(auth, 'POST', { username: 'a', password: 'nope' })).code, 401);
    const admin = (await call(auth, 'POST', { username: 'a', password: 'test-pass-1' })).body.token;
    const viewer = (await call(auth, 'POST', { username: 'v', password: 'test-pass-2' })).body.token;
    eq((await call(sync, 'GET', null, `${admin}x`)).code, 401, 'tampered token');
    eq((await call(sync, 'GET', null, admin)).body.empty, true);
    const xlsx = X.toBase64(S.db());
    eq((await call(sync, 'PUT', { version: null, xlsx }, viewer)).code, 403);
    eq((await call(sync, 'PUT', { version: null, xlsx }, admin)).body.version, 's1');
    eq((await call(sync, 'PUT', { version: null, xlsx }, admin)).code, 409);
    eq((await call(sync, 'PUT', { version: 's1', xlsx }, admin)).body.version, 's2');
    eq((await call(sync, 'GET', null, viewer)).body.xlsx, xlsx);
  } finally {
    window.fetch = realFetch;
  }
});

await test('admin adds HR users who can save; blocking and password reset sign them out', async () => {
  const { default: manage } = await import('../api/users.js');
  const realFetch = window.fetch;
  const files = {};
  let n = 0;
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  window.fetch = async (url, opt = {}) => {
    if (url.includes('/branches/')) return reply(200, {});
    const path = url.split('/contents/')[1].split('?')[0];
    if (opt.method === 'PUT') { files[path] = { sha: `u${++n}`, content: JSON.parse(opt.body).content }; return reply(200, { content: files[path] }); }
    return files[path] ? reply(200, files[path]) : reply(404, {});
  };
  try {
    const login = async (username, password) => (await call(auth, 'POST', { username, password })).body.token;
    const admin = await login('a', 'test-pass-1');
    const add = { action: 'add', username: 'hr.lead', name: 'HR Lead', role: 'staff', password: 'test-pass-3' };
    eq((await call(manage, 'POST', add, admin)).code, 200, 'add');
    eq((await call(manage, 'POST', add, admin)).code, 400, 'duplicate');
    eq(atob(files['data/users.json'].content).includes('test-pass-3'), false, 'password stored in clear');
    const hr = await login('hr.lead', 'test-pass-3');
    eq((await call(manage, 'GET', null, hr)).code, 403, 'staff managing users');
    eq((await call(sync, 'PUT', { version: null, xlsx: X.toBase64(S.db()) }, hr)).code, 200, 'staff save');
    const change = { action: 'update', username: 'hr.lead', name: 'HR Lead', role: 'staff', active: false };
    await call(manage, 'POST', change, admin);
    eq((await call(sync, 'GET', null, hr)).code, 401, 'blocked user');
    await call(manage, 'POST', { ...change, active: true, password: 'test-pass-4' }, admin);
    eq((await call(sync, 'GET', null, hr)).code, 401, 'old token after reset');
    eq((await call(sync, 'GET', null, await login('hr.lead', 'test-pass-4'))).code, 200, 'new password');
  } finally {
    window.fetch = realFetch;
  }
});

for (const [k, v] of Object.entries(window.__backup)) {
  if (v === null) localStorage.removeItem(k);
  else localStorage.setItem(k, v);
}
const failed = results.filter((r) => r.startsWith('FAIL')).length;
results.push(`\n${results.length - failed} passed, ${failed} failed`);
document.getElementById('out').textContent = results.join('\n');
