'use strict';
// Concurrency tests: real HTTP requests from many separately signed-in terminals against one central server.
// These prove the server-side transaction rules under concurrent load. They are not a test of the POS screens,
// real networks, or real tills: see docs/MULTI_TERMINAL_TEST_REPORT.md for what is and is not covered.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { startServer, Client, authKeyFor } = require('../helpers/harness');

const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');
const rnd = () => crypto.randomBytes(6).toString('hex');
const dev = id => ({ headers: { 'X-Device-Id': id } });

async function fleet(n) {
  // Sign-in and event limits are lifted here: the fleet signs in 25 terminals from one address within seconds.
  const srv = await startServer({ rateLimits: { auth: 1e7, events: 1e7, api: 1e7, lookup: 1e7 } });
  try {
    const owner = new Client(srv.origin);
    assert.equal((await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false })).status, 200);
    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    const terminals = [];
    for (let i = 1; i <= n; i++) {
      const name = `Terminal${String(i).padStart(2, '0')}`;
      const key = authKeyFor(name, 'Terminal#Passw0rd');
      const device = `till-${String(i).padStart(2, '0')}-${rnd().slice(0, 6)}`;
      assert.equal((await owner.post('/api/auth/enroll', { username: name, role: 'employee', authKey: key.toString('base64') })).status, 200);
      const c = new Client(srv.origin);
      assert.equal((await c.login(name, key)).status, 200);
      assert.equal((await owner.post('/api/stock/devices', { id: device, name })).status, 200);
      terminals.push({ name, client: c, device });
    }
    return { srv, owner, terminals };
  } catch (err) {
    await srv.stop();
    throw err;
  }
}
async function product(owner, name, qty) {
  const r = await owner.post('/api/stock/products', { name, salePrice: 500, costPrice: 300, openingQty: qty });
  assert.equal(r.status, 201);
  return r.body.id;
}
const qty = (srv, id) => srv.db.prepare('SELECT qty FROM stock_products WHERE id = ?').get(id).qty;
const sale = (t, key, lines) => t.client.post('/api/stock/transactions', { kind: 'sale', idempotencyKey: key, lines }, dev(t.device));

test('25 terminals selling the same product at the same moment never oversell', async () => {
  const { srv, owner, terminals } = await fleet(25);
  try {
    const id = await product(owner, 'Burst item', 50);
    const jobs = [];
    for (const t of terminals) for (let i = 0; i < 8; i++) jobs.push(sale(t, `burst-${t.name}-${i}-${rnd()}`, [{ productId: id, qty: 1 }]));
    const results = await Promise.all(jobs);
    const applied = results.filter(r => r.status === 201).length;
    const refused = results.filter(r => r.status === 409).length;
    const other = results.length - applied - refused;
    assert.equal(other, 0, 'no unexpected status codes (no 5xx, no 403)');
    assert.equal(applied, 50, 'exactly the stock on hand was sold');
    assert.equal(refused, 150, 'every other attempt was refused with a reason');
    assert.equal(qty(srv, id), 0);
    const sold = srv.db.prepare("SELECT COALESCE(SUM(delta), 0) AS s FROM stock_movements WHERE product_id = ? AND idem_key NOT LIKE 'opening-%'").get(id).s;
    assert.equal(sold, -50, 'the sale movements add up to the 50 units sold');
    const total = srv.db.prepare('SELECT COALESCE(SUM(delta), 0) AS s FROM stock_movements WHERE product_id = ?').get(id).s;
    assert.equal(total, qty(srv, id), 'opening stock plus every movement equals the current quantity');
    assert.equal(srv.stock.ledgerCheck().every(r => r.consistent), true);
    assert.equal(srv.db.pragma('integrity_check', { simple: true }), 'ok');
  } finally { await srv.stop(); }
});

test('50 identical retries sent in parallel apply exactly once', async () => {
  const { srv, owner, terminals } = await fleet(25);
  try {
    const id = await product(owner, 'Retry item', 10);
    const key = `same-${rnd()}`;
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => sale(terminals[i % 25], key, [{ productId: id, qty: 1 }])));
    assert.equal(results.filter(r => r.status === 201).length, 1);
    assert.equal(results.filter(r => r.status === 200 && r.body.status === 'duplicate').length, 49);
    assert.equal(qty(srv, id), 9, 'stock fell by one, not fifty');
  } finally { await srv.stop(); }
});

test('a response lost after the server committed is recovered by retrying with the same key', async () => {
  const { srv, owner, terminals } = await fleet(2);
  try {
    const id = await product(owner, 'Lost-response item', 5);
    const t = terminals[0];
    const key = `lost-${rnd()}`;
    const body = JSON.stringify({ kind: 'sale', idempotencyKey: key, lines: [{ productId: id, qty: 1 }] });
    const ctl = new AbortController();
    const inFlight = fetch(srv.origin + '/api/stock/transactions', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', cookie: t.client.cookie, 'x-csrf-token': t.client.csrf, 'x-device-id': t.device },
      body,
    }).catch(err => err);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !srv.db.prepare('SELECT 1 FROM stock_transactions WHERE idem_key = ?').get(key)) {
      await new Promise(r => setTimeout(r, 2));
    }
    assert.ok(srv.db.prepare('SELECT 1 FROM stock_transactions WHERE idem_key = ?').get(key), 'the server committed the sale');
    ctl.abort(); // the terminal never receives the answer
    await inFlight;
    const retry = await sale(t, key, [{ productId: id, qty: 1 }]);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.status, 'duplicate', 'the retry is recognised, not sold again');
    assert.equal(qty(srv, id), 4, 'stock fell by exactly one');
  } finally { await srv.stop(); }
});

test('a server restart keeps the stock, the ledger and the retry protection', async () => {
  const { srv, owner, terminals } = await fleet(3);
  const dataDir = srv.dataDir;
  let srv2 = null;
  try {
    const id = await product(owner, 'Restart item', 20);
    const first = `before-restart-${rnd()}`;
    assert.equal((await sale(terminals[0], first, [{ productId: id, qty: 4 }])).status, 201);
    const before = srv.stock.snapshot();
    await srv.stop();

    srv2 = await startServer({ dataDir });
    const after = srv2.stock.snapshot();
    assert.deepEqual(after, before, 'the snapshot survives the restart');
    const t = terminals[0];
    const reattached = new Client(srv2.origin);
    reattached.cookie = t.client.cookie;
    reattached.csrf = t.client.csrf;
    const replay = await sale(Object.assign({}, t, { client: reattached }), first, [{ productId: id, qty: 4 }]);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.status, 'duplicate', 'the key from before the restart is still known');
    assert.equal(qty(srv2, id), 16, 'the replay did not sell again');
    const next = await sale(Object.assign({}, t, { client: reattached }), `after-restart-${rnd()}`, [{ productId: id, qty: 1 }]);
    assert.equal(next.status, 201);
    assert.equal(qty(srv2, id), 15);
    assert.equal(srv2.stock.ledgerCheck().every(r => r.consistent), true);
  } finally {
    if (srv2) await srv2.stop();
  }
});

test('after a burst every terminal sees the same quantities as the central database', async () => {
  const { srv, owner, terminals } = await fleet(25);
  try {
    const a = await product(owner, 'Shared A', 30);
    const b = await product(owner, 'Shared B', 30);
    const jobs = [];
    for (const t of terminals) for (let i = 0; i < 4; i++) jobs.push(sale(t, `mix-${t.name}-${i}-${rnd()}`, [{ productId: i % 2 ? a : b, qty: 1 }, { productId: i % 2 ? b : a, qty: 1 }]));
    await Promise.all(jobs);
    const central = JSON.stringify(srv.stock.snapshot());
    for (const t of terminals) {
      const r = await t.client.get('/api/stock/snapshot', dev(t.device));
      assert.equal(JSON.stringify(r.body.products), central, `${t.name} matches the central database`);
    }
    assert.equal(srv.stock.ledgerCheck().every(r => r.consistent), true);
  } finally { await srv.stop(); }
});

test('the stock tables and the backup of them pass the integrity and restore drill', async () => {
  const { srv, owner, terminals } = await fleet(2);
  try {
    const id = await product(owner, 'Backed-up item', 6);
    await sale(terminals[0], `bk-${rnd()}`, [{ productId: id, qty: 2 }]);
    const created = await owner.post('/api/backups', {});
    assert.equal(created.status, 200);
    assert.ok(created.body.counts.stock_movements >= 2);
    const drill = await owner.post(`/api/backups/${created.body.id}/drill`, {});
    assert.equal(drill.body.ok, true, JSON.stringify(drill.body));
    assert.equal(drill.body.restored.stock_products, created.body.counts.stock_products);
    assert.equal(drill.body.restored.stock_movements, created.body.counts.stock_movements);
  } finally { await srv.stop(); }
});
