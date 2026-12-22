'use strict';
// Desktop restore test: an empty v10 install restores the v9 fixture (made by the unmodified v9 app),
// the Owner signs in, and the live app's numbers are compared with the snapshot taken in v9.
// It also checks that a second restore is refused, and that an interrupted restore is rolled back on the next start.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..', '..');
const { startServer } = require(path.join(ROOT, 'tests', 'helpers', 'harness'));
const FIX = path.join(ROOT, 'tests', 'fixtures', 'legacy-v9');
const TEXT = fs.readFileSync(path.join(FIX, 'v9-generated-backup.txt'), 'utf8');
const EXPECTED = JSON.parse(fs.readFileSync(path.join(FIX, 'v9-generated-expected.json'), 'utf8'));
const PW = 'Owner#Fixture1';

const results = [];
const consoleIssues = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let win = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + String(detail).slice(0, 200) + ']' : ''}`);
}
const js = code => win.webContents.executeJavaScript(code, true);
async function waitFor(code, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await js(code)) return true; } catch (e) { /* page busy */ }
    await sleep(250);
  }
  return false;
}
function compare(actual, expected, keys) {
  return keys.filter(k => JSON.stringify(actual[k]) !== JSON.stringify(expected[k])).map(k => `${k}: ${JSON.stringify(actual[k])} != ${JSON.stringify(expected[k])}`);
}
const SUMMARY_KEYS = ['shop', 'employees', 'owners', 'products', 'productUnits', 'productCostValue', 'productSaleValue', 'customers',
  'suppliers', 'usedPhonePurchases', 'purchases', 'sales', 'salesTotal', 'expenses', 'expensesTotal', 'paperMm', 'seq'];

async function main() {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'amh-restore-')));
  const srv = await startServer({ clock: Date.now });
  win = new BrowserWindow({
    show: true, width: 1280, height: 860,
    webPreferences: { preload: path.join(ROOT, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('console-message', (...args) => {
    const d = args.length > 1 && typeof args[1] === 'object' ? args[1] : { level: args[1], message: args[2] };
    const level = typeof d.level === 'number' ? ['verbose', 'info', 'warning', 'error'][d.level] : d.level;
    if (level === 'error' && !/CreatePlatformSocket|ssl_client|dbus|GPU|gpu/i.test(String(d.message))) {
      consoleIssues.push(String(d.message).slice(0, 160));
      console.log('[page error]', String(d.message).slice(0, 200));
    }
  });

  await win.loadURL(srv.origin + '/');
  check('an empty install shows the first-run screen', await waitFor("/create the owner account/i.test(document.body.textContent)"));
  check('the first-run screen offers restoring the old app backup', await waitFor("!!document.getElementById('amh-restore-btn') && !!window.AMH", 15000));

  const plan = await js(`AMH.legacyPlan(${JSON.stringify(TEXT)}, ${JSON.stringify(PW)})`);
  check('the v9 backup opens with the Owner password', !!plan && plan.ok === true, plan && (plan.message || plan.code));
  if (!plan || !plan.ok) { finish(); return; }
  const mismatches = compare(plan.summary, EXPECTED, SUMMARY_KEYS);
  check('the restore check reports the v9 numbers', mismatches.length === 0, mismatches.join('; '));
  check('the repeated customer id is reported, not removed', JSON.stringify(plan.duplicates) === JSON.stringify(EXPECTED.duplicates));

  const commit = await js(`AMH.legacyCommit(${JSON.stringify(plan)})`);
  check('the verified backup is written to this device', !!commit && commit.ok === true, commit && commit.message);
  const restoredVault = await js("HKV.get('vault')");

  await js('location.reload()');
  await sleep(2500);
  check('after the restore the sign-in screen is shown', await waitFor("!!document.getElementById('pw')", 25000));
  await js(`(()=>{document.getElementById('un').value='Owner';document.getElementById('pw').value=${JSON.stringify(PW)};login();return true})()`);
  check('the Owner signs in with the restored password', await waitFor("typeof DB !== 'undefined' && !!DB && Array.isArray(DB.stock)", 60000));

  const live = await js(`(()=>({
    shop: V.shop, employees: V.users.length, owners: V.users.filter(u => u.r === 'owner').length,
    products: DB.stock.length, productUnits: DB.stock.reduce((a, r) => a + r.q, 0),
    productCostValue: DB.stock.reduce((a, r) => a + r.q * r.c, 0),
    productSaleValue: DB.stock.reduce((a, r) => a + r.q * r.p, 0),
    customers: DB.customers.length,
    suppliers: new Set([...DB.usedbuy.map(r => r.sname.toLowerCase()), ...DB.purchases.map(r => r.sup.toLowerCase())]).size,
    usedPhonePurchases: DB.usedbuy.length, purchases: DB.purchases.length,
    sales: DB.sales.length, salesTotal: DB.sales.reduce((a, r) => a + r.total, 0),
    expenses: DB.expenses.length, expensesTotal: DB.expenses.reduce((a, r) => a + r.amt, 0),
    paperMm: DB.paper, seq: DB.seq
  }))()`);
  const liveMismatch = compare(live, EXPECTED, SUMMARY_KEYS);
  check('the live app shows the same numbers as the v9 snapshot', liveMismatch.length === 0, liveMismatch.join('; '));

  const before = await js("HKV.get('vault')");
  const again = await js(`AMH.legacyPlan(${JSON.stringify(TEXT)}, ${JSON.stringify(PW)})`);
  check('a second restore is refused while shop data exists', again.code === 'device-has-data', again.code);
  check('the refused restore leaves the existing data untouched', (await js("HKV.get('vault')")) === before);
  // The sign-in re-saves the vault (new ciphertext), so the exact-text check belongs right after the restore.
  check('the vault written by the restore is exactly the verified backup', restoredVault === plan.text);

  // Interrupted restore: simulate a crash after the vault was partly written, then start the app again.
  await js(`(async()=>{HKV.set('hubosPreRestore', ${JSON.stringify(before)});HKV.set('hubosRestoreState','writing');HKV.set('vault','{"broken":true}');await HKV.flush();return true})()`);
  await js('location.reload()');
  await sleep(3500);
  const afterCrash = await js("HKV.get('vault')");
  const state = await js("HKV.get('hubosRestoreState')");
  const note = await js("window.amhRecovered || ''");
  check('an interrupted restore is rolled back on the next start', afterCrash === before && state === 'rolled-back', `state=${state}`);
  check('the Owner is told that the previous data was put back', /previous data/.test(note), note.slice(0, 80));
  check('the page is usable after the rollback', await waitFor("!!document.getElementById('pw')", 25000));

  finish();
}

function finish() {
  const failed = results.filter(r => !r.ok);
  check('no JavaScript errors in the page console', consoleIssues.length === 0, consoleIssues.slice(0, 2).join(' | '));
  const summary = { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, total: results.length, results, consoleIssues, finishedAt: new Date().toISOString() };
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'legacy-restore-desktop-results.json'), JSON.stringify(summary, null, 2));
  console.log(`\nRESTORE DESKTOP: ${summary.passed}/${summary.total} passed`);
  app.exit(failed.length ? 1 : 0);
}

app.whenReady().then(() => {
  main().catch(err => {
    console.error('RESTORE TEST CRASHED:', err && err.stack ? err.stack : err);
    app.exit(2);
  });
});
