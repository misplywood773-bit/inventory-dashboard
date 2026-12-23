/**
 * Google Sheets backend. Setup:
 * 1. Create a Google Sheet, open Extensions > Apps Script and paste this file.
 * 2. Project Settings > Script properties: add SYNC_TOKEN = a long random string.
 * 3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * 4. Set APPS_SCRIPT_URL (the /exec URL) and APPS_SCRIPT_TOKEN (same string) on Vercel.
 * The Sheet can be downloaded as .xlsx at any time. Do not edit it by hand.
 */
var TABLES = ['sim_inventory', 'sales_kit_stock', 'head_office_assets', 'allocations_log', 'employees', 'stock_thresholds'];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var token = props.getProperty('SYNC_TOKEN');
    if (!token || body.token !== token) return json({ error: 'Bad token' });
    lock.waitLock(20000);
    var version = props.getProperty('VERSION');
    var book = SpreadsheetApp.getActiveSpreadsheet();

    if (body.action === 'pull') {
      if (!version) return json({ empty: true, version: null });
      var tables = {};
      TABLES.forEach(function (name) { tables[name] = readTable(book.getSheetByName(name)); });
      return json({ version: version, tables: tables });
    }
    if (body.action === 'push') {
      if (!body.force && (body.version || null) !== (version || null)) return json({ conflict: true });
      TABLES.forEach(function (name) { writeTable(book, name, body.tables[name] || []); });
      SpreadsheetApp.flush();
      var next = String(Number(version || 0) + 1);
      props.setProperty('VERSION', next);
      return json({ version: next });
    }
    if (body.action === 'users_get') return json({ users: JSON.parse(props.getProperty('USERS') || '[]') });
    if (body.action === 'users_put') {
      props.setProperty('USERS', JSON.stringify(body.users));
      return json({ ok: true });
    }
    return json({ error: 'Unknown action' });
  } catch (err) {
    return json({ error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function writeTable(book, name, rows) {
  var sheet = book.getSheetByName(name) || book.insertSheet(name);
  sheet.clearContents();
  if (!rows.length) return;
  var cols = Object.keys(rows[0]);
  var values = [cols].concat(rows.map(function (r) { return cols.map(function (c) { return r[c] === undefined ? '' : r[c]; }); }));
  var range = sheet.getRange(1, 1, values.length, cols.length);
  range.setNumberFormat('@'); // plain text: keeps ICCIDs intact and blocks formula injection
  range.setValues(values);
  sheet.setFrozenRows(1);
}

function readTable(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getDisplayValues();
  var cols = values.shift();
  return values.map(function (row) {
    var o = {};
    cols.forEach(function (c, i) { o[c] = row[i]; });
    return o;
  });
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
