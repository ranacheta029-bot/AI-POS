'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('v10.2 central stock bridge is loaded by the POS boot sequence', () => {
  assert.match(read('public/index.html'), /bridge-stock\.js/);
  assert.match(read('public/index.html'), /AMH\.stockSale\(cart,s\)/);
  assert.match(read('public/index.html'), /AMH\.stockPurchase\(inv\.lines\)/);
});

test('stock bridge uses idempotent server transactions and durable queue', () => {
  const s = read('public/js/bridge-stock.js');
  assert.match(s, /idempotencyKey: key\(\)/);
  assert.match(s, /amh_central_stock_queue_v1/);
  assert.match(s, /rejected/);
  assert.match(s, /ambiguousServerMatch/);
  assert.match(s, /\/api\/stock\/transactions/);
});

test('server can be configured for HTTPS and refuses missing TLS material', () => {
  const s = read('server/app.js');
  assert.match(s, /https\.createServer/);
  assert.match(s, /AMH_TLS_KEY_FILE and AMH_TLS_CERT_FILE are missing/);
  assert.match(read('server/config.js'), /tlsKeyFile/);
});

test('central stock mode does not claim IMEI handset ledger support', () => {
  assert.match(read('public/js/bridge-stock.js'), /Mobile handset IMEI inventory is not integrated/);
  assert.match(read('public/index.html'), /Central stock mode currently covers accessories only/);
});
