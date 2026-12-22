'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, Client, authKeyFor } = require('../helpers/harness');

const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');
const ALI_KEY = authKeyFor('Ali', 'Ali#Passw0rd');
const DEV_OWNER = 'terminal-owner-01';
const DEV_ALI = 'terminal-ali-01';
const dev = id => ({ headers: { 'X-Device-Id': id } });
const rnd = () => crypto.randomBytes(6).toString('hex');

async function world() {
  const srv = await startServer();
  const owner = new Client(srv.origin);
  assert.equal((await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false })).status, 200);
  assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
  assert.equal((await owner.post('/api/auth/enroll', { username: 'Ali', role: 'employee', authKey: ALI_KEY.toString('base64') })).status, 200);
  const ali = new Client(srv.origin);
  assert.equal((await ali.login('Ali', ALI_KEY)).status, 200);
  assert.equal((await owner.post('/api/stock/devices', { id: DEV_OWNER, name: 'Owner laptop' })).status, 200);
  assert.equal((await owner.post('/api/stock/devices', { id: DEV_ALI, name: 'Till 1' })).status, 200);
  return { srv, owner, ali };
}
async function snapshotOf(client, device) {
  const r = await client.get('/api/stock/snapshot', dev(device));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.products;
}
async function product(owner, name, qty, price = 500, cost = 300) {
  const r = await owner.post('/api/stock/products', { name, salePrice: price, costPrice: cost, openingQty: qty });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}
const sale = (client, device, key, lines) => client.post('/api/stock/transactions', { kind: 'sale', idempotencyKey: key, lines }, dev(device));

test('central products are created by the Owner with an opening count and a matching ledger', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'USB Cable 1m', 10);
    const row = (await snapshotOf(ali, DEV_ALI)).find(p => p.id === id);
    assert.equal(row.qty, 10);
    assert.equal(row.version, 1);
    const ledger = srv.stock.ledgerCheck().find(r => r.id === id);
    assert.equal(ledger.movedSum, 10);
    assert.equal(ledger.consistent, true);
  } finally { await srv.stop(); }
});

test('a sale is applied once; a retry with the same key is a duplicate; the same key with other content is refused', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Charger', 5, 1500, 900);
    const k = `sale-a-${rnd()}`;
    const first = await sale(ali, DEV_ALI, k, [{ productId: id, qty: 2 }]);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.lines[0].qtyAfter, 3);
    const retry = await sale(ali, DEV_ALI, k, [{ productId: id, qty: 2 }]);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.status, 'duplicate');
    assert.equal((await snapshotOf(ali, DEV_ALI)).find(p => p.id === id).qty, 3, 'the retry did not sell twice');
    const other = await sale(ali, DEV_ALI, k, [{ productId: id, qty: 1 }]);
    assert.equal(other.status, 422);
  } finally { await srv.stop(); }
});

test('a sale beyond the central stock is rejected with the reason; the same answer comes back on retry; stock never goes negative', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Screen guard', 7, 250, 80);
    const k = `sale-b-${rnd()}`;
    const r = await sale(ali, DEV_ALI, k, [{ productId: id, qty: 8 }]);
    assert.equal(r.status, 409);
    assert.equal(r.body.status, 'rejected');
    assert.deepEqual(r.body.conflicts[0], { productId: id, reason: 'insufficient-stock', available: 7, requested: 8 });
    const again = await sale(ali, DEV_ALI, k, [{ productId: id, qty: 8 }]);
    assert.equal(again.status, 409);
    assert.equal(again.body.status, 'rejected-duplicate');
    assert.equal((await snapshotOf(ali, DEV_ALI)).find(p => p.id === id).qty, 7);
    const unknown = await sale(ali, DEV_ALI, `sale-c-${rnd()}`, [{ productId: 'does-not-exist-123', qty: 1 }]);
    assert.equal(unknown.status, 409);
    assert.equal(unknown.body.conflicts[0].reason, 'unknown-product');
    assert.equal(srv.stock.ledgerCheck().every(r => r.consistent), true);
  } finally { await srv.stop(); }
});

test('staff can sell but cannot buy stock, adjust it, or create products', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Earphones', 4);
    const buy = await ali.post('/api/stock/transactions', { kind: 'purchase', idempotencyKey: `buy-${rnd()}`, lines: [{ productId: id, qty: 5 }] }, dev(DEV_ALI));
    assert.equal(buy.status, 403);
    const adj = await ali.post('/api/stock/transactions', { kind: 'adjust', idempotencyKey: `adj-${rnd()}`, lines: [{ productId: id, delta: 5 }], reason: 'count' }, dev(DEV_ALI));
    assert.equal(adj.status, 403);
    assert.equal((await ali.post('/api/stock/products', { name: 'X', salePrice: 1, costPrice: 1, openingQty: 3 })).status, 403);
    const purchase = await owner.post('/api/stock/transactions', { kind: 'purchase', idempotencyKey: `buy-o-${rnd()}`, lines: [{ productId: id, qty: 5 }] }, dev(DEV_OWNER));
    assert.equal(purchase.status, 201);
    assert.equal((await snapshotOf(owner, DEV_OWNER)).find(p => p.id === id).qty, 9);
  } finally { await srv.stop(); }
});

test('adjustments need a reason, a non-zero delta, and can require the expected version', async () => {
  const { srv, owner } = await world();
  try {
    const id = await product(owner, 'Cable', 10);
    const noReason = await owner.post('/api/stock/transactions', { kind: 'adjust', idempotencyKey: `adj-r-${rnd()}`, lines: [{ productId: id, delta: -2 }] }, dev(DEV_OWNER));
    assert.equal(noReason.status, 400);
    const zero = await owner.post('/api/stock/transactions', { kind: 'adjust', idempotencyKey: `adj-z-${rnd()}`, lines: [{ productId: id, delta: 0 }], reason: 'x' }, dev(DEV_OWNER));
    assert.equal(zero.status, 400);
    const ok = await owner.post('/api/stock/transactions', { kind: 'adjust', idempotencyKey: `adj-v1-${rnd()}`, lines: [{ productId: id, delta: -2, expectedVersion: 1 }], reason: 'damaged' }, dev(DEV_OWNER));
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const stale = await owner.post('/api/stock/transactions', { kind: 'adjust', idempotencyKey: `adj-v2-${rnd()}`, lines: [{ productId: id, delta: 1, expectedVersion: 1 }], reason: 'count' }, dev(DEV_OWNER));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.conflicts[0].reason, 'version-changed');
    assert.equal(stale.body.conflicts[0].currentVersion, 2);
    assert.equal((await snapshotOf(owner, DEV_OWNER)).find(p => p.id === id).qty, 8);
  } finally { await srv.stop(); }
});

test('negative stock needs an explicit Owner permission and is flagged when it is allowed', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Adapter', 3);
    assert.equal((await sale(ali, DEV_ALI, `neg-1-${rnd()}`, [{ productId: id, qty: 5 }])).status, 409);
    assert.equal((await ali.put('/api/stock/policy', { allowNegative: true })).status, 403);
    assert.equal((await owner.put('/api/stock/policy', { allowNegative: true })).status, 200);
    const allowed = await sale(ali, DEV_ALI, `neg-2-${rnd()}`, [{ productId: id, qty: 5 }]);
    assert.equal(allowed.status, 201);
    assert.equal(allowed.body.negative, true);
    assert.equal(allowed.body.lines[0].qtyAfter, -2);
    assert.equal((await owner.put('/api/stock/policy', { allowNegative: false })).status, 200);
    assert.equal((await sale(ali, DEV_ALI, `neg-3-${rnd()}`, [{ productId: id, qty: 1 }])).status, 409, 'with the permission off, the balance may not fall further');
  } finally { await srv.stop(); }
});

test('terminals must be approved; a revoked terminal is stopped at once and can be approved again', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Tape', 9);
    const rogue = await sale(ali, 'terminal-rogue-99', `dev-1-${rnd()}`, [{ productId: id, qty: 1 }]);
    assert.equal(rogue.status, 403);
    assert.match(rogue.body.error, /not approved/);
    const none = await ali.post('/api/stock/transactions', { kind: 'sale', idempotencyKey: `dev-2-${rnd()}`, lines: [{ productId: id, qty: 1 }] });
    assert.equal(none.status, 400);
    assert.equal((await owner.post(`/api/stock/devices/${DEV_ALI}/revoke`, {})).status, 200);
    const revoked = await sale(ali, DEV_ALI, `dev-3-${rnd()}`, [{ productId: id, qty: 1 }]);
    assert.equal(revoked.status, 403);
    assert.match(revoked.body.error, /revoked/);
    assert.equal((await owner.post('/api/stock/devices', { id: DEV_ALI, name: 'Till 1' })).status, 200);
    assert.equal((await sale(ali, DEV_ALI, `dev-4-${rnd()}`, [{ productId: id, qty: 1 }])).status, 201);
    const list = await owner.get('/api/stock/devices');
    assert.equal(list.body.devices.length, 2);
  } finally { await srv.stop(); }
});

test('an offline queue replayed after reconnect applies each sale once and reports the ones the stock cannot cover', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Sim card', 3);
    const queue = Array.from({ length: 5 }, (_, i) => ({ key: `offline-${i}-${rnd()}`, lines: [{ productId: id, qty: 1 }] }));
    const results = [];
    for (const q of queue) results.push((await sale(ali, DEV_ALI, q.key, q.lines)).status);
    assert.deepEqual(results, [201, 201, 201, 409, 409]);
    assert.equal((await snapshotOf(ali, DEV_ALI)).find(p => p.id === id).qty, 0, 'never negative');
    const replay = [];
    for (const q of queue) replay.push((await sale(ali, DEV_ALI, q.key, q.lines)).status);
    assert.deepEqual(replay, [200, 200, 200, 409, 409], 'a second replay changes nothing');
    assert.equal((await snapshotOf(ali, DEV_ALI)).find(p => p.id === id).qty, 0);
    assert.equal(srv.stock.ledgerCheck().find(r => r.id === id).consistent, true);
  } finally { await srv.stop(); }
});

test('a multi-line sale is atomic: when one line cannot be covered, no line is applied', async () => {
  const { srv, owner, ali } = await world();
  try {
    const a = await product(owner, 'Product A', 5);
    const b = await product(owner, 'Product B', 0);
    const r = await sale(ali, DEV_ALI, `atomic-${rnd()}`, [{ productId: a, qty: 2 }, { productId: b, qty: 1 }]);
    assert.equal(r.status, 409);
    const snap = await snapshotOf(ali, DEV_ALI);
    assert.equal(snap.find(p => p.id === a).qty, 5, 'product A was not touched');
    assert.equal(snap.find(p => p.id === b).qty, 0);
    assert.equal(srv.stock.ledgerCheck().every(r => r.consistent), true);
  } finally { await srv.stop(); }
});

test('stock calls need a live session', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Battery', 2);
    assert.equal((await ali.logout()).status, 200);
    assert.equal((await ali.get('/api/stock/snapshot', dev(DEV_ALI))).status, 401);
    const anon = new Client(srv.origin);
    const r = await anon.post('/api/stock/transactions', { kind: 'sale', idempotencyKey: `anon-${rnd()}`, lines: [{ productId: id, qty: 1 }] }, dev(DEV_ALI));
    assert.equal(r.status, 401);
  } finally { await srv.stop(); }
});

test('the audit chain still verifies after stock activity', async () => {
  const { srv, owner, ali } = await world();
  try {
    const id = await product(owner, 'Pouch', 4);
    await sale(ali, DEV_ALI, `audit-${rnd()}`, [{ productId: id, qty: 1 }]);
    await sale(ali, DEV_ALI, `audit-${rnd()}`, [{ productId: id, qty: 9 }]);
    const v = await owner.get('/api/audit/verify');
    assert.equal(v.body.ok, true);
    assert.ok(v.body.count >= 3);
    const rows = srv.db.prepare("SELECT action FROM audit WHERE action LIKE 'stock_%'").all().map(r => r.action);
    assert.ok(rows.includes('stock_sale') && rows.includes('stock_rejected'));
  } finally { await srv.stop(); }
});
