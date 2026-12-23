/* Demo data, created through the normal operations so it exercises the same rules. */
(function () {
  'use strict';
  const App = window.App;
  const S = App.store;

  App.sample = function () {
    if (S.db().allocations_log.length) throw new Error('Sample data can only be loaded into an empty system.');
    const asha = { employee_id: 'EMP001', name: 'Asha Verma', department: 'Sales', designation: 'Executive' };
    const ravi = { employee_id: 'EMP002', name: 'Ravi Kumar', department: 'Accounts', designation: 'Manager' };

    S.ops.addSimBatch({ sims: Array.from({ length: 10 }, (_, i) => ({ sim_number: `89910000000000000${String(i + 1).padStart(2, '0')}`, mobile_number: `90000000${String(i + 1).padStart(2, '0')}` })), operator: 'Airtel', batch_id: 'BATCH-001' });
    [['Shirt', 'M', 20], ['Shirt', 'L', 15], ['Kit', '', 12], ['File', '', 40], ['Bag', '', 4]].forEach(([item, variant, quantity]) => S.ops.receiveKit({ item, variant, quantity }));
    [['Laptop', 6, 'Dell Latitude'], ['Phone', 8, 'Samsung A-series'], ['Monitor', 6, 'LG 22"'], ['CPU', 6, 'HP ProDesk'], ['Keyboard', 8, 'Logitech'], ['Mouse', 8, 'Logitech'], ['UPS', 3, 'APC 600VA']]
      .forEach(([item, quantity, brand_model]) => S.ops.receiveAsset({ item, quantity, individual: true, brand_model }));
    [['Laptop Charger', 6], ['Phone Charger', 10], ['Calculator', 9], ['Diary', 30], ['Bottle', 25]].forEach(([item, quantity]) => S.ops.receiveAsset({ item, quantity, individual: false }));

    S.ops.allocate({ employee: asha, lines: [{ category: 'SIM', item: 'SIM', ref_id: '8991000000000000001' }, { category: 'SALES_KIT', item: 'Shirt', variant: 'M', quantity: 2 }, { category: 'SALES_KIT', item: 'Bag', quantity: 1 }], remarks: 'Joining kit' });
    const pick = (item) => ({ category: 'HO_ASSET', item, ref_id: S.db().head_office_assets.find((a) => a.item === item && a.status !== 'Allocated').asset_id });
    S.ops.allocate({ employee: ravi, lines: ['Monitor', 'CPU', 'Keyboard', 'Mouse', 'UPS'].map(pick), bundle_id: 'WS-ACC-01' });
    S.ops.allocate({ employee: ravi, lines: [{ category: 'HO_ASSET', item: 'Calculator', quantity: 1 }, { category: 'HO_ASSET', item: 'Diary', quantity: 2 }] });
  };
})();
