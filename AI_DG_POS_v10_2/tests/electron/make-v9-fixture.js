'use strict';
// Builds the v9 restore fixture by running the UNMODIFIED v9 app (legacy/web-source-v9/index.html) in Electron.
// Data is synthetic and the passwords are test-only. The output is what v9's "Share backup" writes: HKV.get('vault').
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..', '..');
const V9 = path.join(ROOT, 'legacy', 'web-source-v9', 'index.html');
const OUT = path.join(ROOT, 'tests', 'fixtures', 'legacy-v9');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const POPULATE = `(async () => {
  V.users.push(await mkUser('Ali', 'staff', 'Ali#Fixture1'));
  await save();
  const day = 86400000, base = Date.now() - 3 * day;
  const id = () => DB.seq++;
  const s1 = { id: id(), n: 'USB Cable 1m', bar: 'FX-0001', brand: 'Acme', cat: 'Accessories', loc: 'A1', q: 20, c: 300, p: 500 };
  const s2 = { id: id(), n: 'Wall Charger 20W', bar: 'FX-0002', brand: 'Acme', cat: 'Accessories', loc: 'A2', q: 10, c: 900, p: 1500 };
  const s3 = { id: id(), n: 'Screen Guard', bar: 'FX-0003', brand: 'Shield', cat: 'Accessories', loc: 'B1', q: 40, c: 80, p: 250 };
  DB.stock.push(s1, s2, s3);
  const c1 = { id: id(), n: 'Walk-in Customer', ph: '0300-0000001', addr: 'Fixture town' };
  const c2 = { id: id(), n: 'Regular Customer B', ph: '0300-0000002', addr: 'Fixture town' };
  DB.customers.push(c1, c2, { ...c2 }); // the last entry repeats c2's id on purpose (duplicate-record check)
  DB.usedbuy.push({ id: id(), t: base, sname: 'Seller One', sphone: '0300-0000003', cnic: '0000000000000', saddr: 'Fixture road', model: 'Model X', imei: '000000000000000', cond: 'Good', acc: 'Charger', price: 8000, exp: 9500 });
  DB.purchases.push({ id: id(), t: base, sup: 'Supplier A', amt: 12000, items: [{ sid: s1.id, q: 40, c: 300 }] });
  DB.expenses.push({ id: id(), t: base, title: 'Shop rent (fixture)', cat: 'Shop rent', amt: 15000 });
  DB.sales.push({ id: id(), t: base + day, kind: 'pos', lines: [{ i: s1.n, q: 2, p: s1.p, c: s1.c, sid: s1.id }], disc: 0, total: 1000, paid: 1000, cust: c1.id, pm: 'Cash', ref: 'R-1001', ver: false, by: 'Owner' });
  s1.q -= 2;
  DB.sales.push({ id: id(), t: base + 2 * day, kind: 'pos', lines: [{ i: s2.n, q: 1, p: s2.p, c: s2.c, sid: s2.id }, { i: s3.n, q: 2, p: s3.p, c: s3.c, sid: s3.id }], disc: 100, total: 1900, paid: 1900, cust: c2.id, pm: 'Easypaisa', ref: 'R-1002', ver: false, by: 'Ali' });
  s2.q -= 1; s3.q -= 2;
  DB.sales.push({ id: id(), t: base + 2 * day, kind: 'mobile', lines: [{ i: 'Mobile phone (fixture)', q: 1, p: 40000, c: 31000, mid: 0 }], disc: 0, total: 40000, paid: 15000, cust: c2.id, pm: 'Cash', ref: 'R-1003', ver: false, by: 'Ali' });
  DB.paper = 80;
  await save();
  await new Promise(r => setTimeout(r, 1500));
  const suppliers = new Set([...DB.usedbuy.map(r => r.sname.toLowerCase()), ...DB.purchases.map(r => r.sup.toLowerCase())]);
  return {
    shop: V.shop, employees: V.users.length, owners: V.users.filter(u => u.r === 'owner').length,
    products: DB.stock.length,
    productUnits: DB.stock.reduce((a, r) => a + r.q, 0),
    productCostValue: DB.stock.reduce((a, r) => a + r.q * r.c, 0),
    productSaleValue: DB.stock.reduce((a, r) => a + r.q * r.p, 0),
    customers: DB.customers.length, suppliers: suppliers.size,
    usedPhonePurchases: DB.usedbuy.length, purchases: DB.purchases.length,
    sales: DB.sales.length, salesTotal: DB.sales.reduce((a, r) => a + r.total, 0),
    expenses: DB.expenses.length, expensesTotal: DB.expenses.reduce((a, r) => a + r.amt, 0),
    paperMm: DB.paper, seq: DB.seq,
    duplicates: { customers: [String(c2.id)] }
  };
})()`;

async function waitFor(win, code, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await win.webContents.executeJavaScript(code, true)) return true; } catch (e) { /* page still loading */ }
    await sleep(250);
  }
  throw new Error('timed out waiting for: ' + code.slice(0, 90));
}

app.whenReady().then(async () => {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'v9-fixture-')));
  const win = new BrowserWindow({ show: true, width: 1200, height: 800, webPreferences: { contextIsolation: true, sandbox: true } });
  try {
    await win.loadFile(V9);
    await waitFor(win, "!!document.getElementById('sn')");
    await win.webContents.executeJavaScript("(()=>{document.getElementById('sn').value='Fixture Mobile Hub';document.getElementById('p1').value='Owner#Fixture1';document.getElementById('p2').value='Owner#Fixture1';setup();return true})()", true);
    await waitFor(win, "!!document.querySelector('button[onclick^=\"keyDone\"]')");
    await win.webContents.executeJavaScript("(()=>{document.getElementById('ok').checked=true;document.querySelector('button[onclick^=\"keyDone\"]').click();return true})()", true);
    await waitFor(win, "typeof DB !== 'undefined' && !!DB && Array.isArray(DB.stock)");
    const expected = await win.webContents.executeJavaScript(POPULATE, true);
    await sleep(500);
    const vault = await win.webContents.executeJavaScript("HKV.get('vault')", true);
    if (typeof vault !== 'string' || !vault.startsWith('{')) throw new Error('v9 did not produce a vault string');
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'v9-generated-backup.txt'), vault, 'utf8');
    fs.writeFileSync(path.join(OUT, 'v9-generated-expected.json'), JSON.stringify(expected, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(OUT, 'README.md'), [
      '# v9 restore fixture (synthetic)',
      '',
      'Generated by `tests/electron/make-v9-fixture.js`, which runs the **unmodified** v9 app from',
      '`legacy/web-source-v9/index.html` inside Electron, adds synthetic records through the app',
      'itself, and saves the vault exactly as v9 "Share backup" does (`HKV.get("vault")`).',
      '',
      '- Data: synthetic products, customers, sellers, sales, expenses and two accounts.',
      '- Passwords: test-only (`Owner#Fixture1`, `Ali#Fixture1`). They protect nothing real.',
      '- One customer id is repeated on purpose, to test duplicate detection.',
      '- This is **not** a backup made by a shop. A genuine v9 backup.txt is still required (see',
      '  `docs/LEGACY_RESTORE_REPORT.md`).',
      ''
    ].join('\n'), 'utf8');
    console.log('FIXTURE_OK', JSON.stringify({ bytes: vault.length, sales: expected.sales, products: expected.products }));
    app.exit(0);
  } catch (err) {
    console.error('FIXTURE_FAILED', err && err.stack ? err.stack : err);
    app.exit(1);
  }
});
