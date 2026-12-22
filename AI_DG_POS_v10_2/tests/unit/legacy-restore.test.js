'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../../public/js/legacy-restore.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'legacy-v9');
const TEXT = fs.readFileSync(path.join(FIX, 'v9-generated-backup.txt'), 'utf8');
const EXPECTED = JSON.parse(fs.readFileSync(path.join(FIX, 'v9-generated-expected.json'), 'utf8'));
const PW = 'Owner#Fixture1'; // test-only password of the fixture's Owner account

function clone(s) { return JSON.parse(JSON.stringify(s)); }
function flipByte(b64) {
  const buf = Buffer.from(b64, 'base64');
  buf[Math.floor(buf.length / 2)] ^= 0x01;
  return buf.toString('base64');
}
function memStore(init, failFirstSetOf) {
  const m = Object.assign({}, init || {});
  let armed = failFirstSetOf || null;
  return {
    get: k => (k in m ? m[k] : null),
    set: (k, v) => {
      if (armed && armed === k) { armed = null; throw new Error('simulated write failure'); }
      m[k] = String(v);
    },
    flush: async () => {},
    _m: m
  };
}

test('the v9 fixture is a genuine v9 vault envelope (format v=1, owner present, sealed data)', () => {
  const parsed = L.parseText(TEXT);
  assert.equal(parsed.ok, true);
  const env = L.validateEnvelope(parsed.vault);
  assert.equal(env.ok, true);
  assert.deepEqual(env.owners, ['Owner']);
  assert.equal(parsed.vault.v, 1);
});

test('plan: correct password opens the backup, every total matches the v9 snapshot, nothing is migrated', async () => {
  const r = await L.plan('', TEXT, PW);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.owner, 'Owner');
  for (const [key, value] of Object.entries(EXPECTED)) {
    if (key === 'duplicates') continue;
    assert.equal(r.summary[key], value, `summary.${key}`);
  }
  assert.deepEqual(r.duplicates, EXPECTED.duplicates, 'the repeated customer id is reported');
  assert.deepEqual(r.changes, [], 'a complete v9 backup needs no migration');
  assert.equal(r.text, TEXT.trim(), 'the original bytes are kept when nothing changes');
});

test('wrong password is refused before anything is decrypted or written', async () => {
  const r = await L.plan('', TEXT, 'not-the-password');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'wrong-password');
  assert.equal(r.text, undefined);
});

test('damaged shop data (ciphertext altered) is refused as damaged, not as a wrong password', async () => {
  const v = clone(JSON.parse(TEXT));
  v.db.ct = flipByte(v.db.ct);
  const r = await L.plan('', JSON.stringify(v), PW);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'damaged-database');
});

test('altered account key is refused (AES-GCM authentication fails for that account)', async () => {
  const v = clone(JSON.parse(TEXT));
  const idx = v.users.findIndex(u => u.r === 'owner');
  v.users[idx].w.ct = flipByte(v.users[idx].w.ct);
  const r = await L.plan('', JSON.stringify(v), PW);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'wrong-password');
});

test('unsupported format versions, missing parts and non-backup files are refused with a reason', async () => {
  const base = JSON.parse(TEXT);
  const cases = [
    [Object.assign(clone(base), { v: 2 }), 'unsupported-version'],
    [Object.assign(clone(base), { shop: '   ' }), 'missing-shop'],
    [Object.assign(clone(base), { users: [] }), 'no-users'],
    [Object.assign(clone(base), { db: { iv: 'AAAA', ct: 'AAAA' } }), 'damaged-database'],
    [Object.assign(clone(base), { rec: { s: 'AAAA', w: { iv: 'x', ct: 'y' } } }), 'damaged-recovery-record'],
  ];
  for (const [vault, code] of cases) {
    const r = await L.plan('', JSON.stringify(vault), PW);
    assert.equal(r.ok, false, code);
    assert.equal(r.code, code);
    assert.ok(r.message.length > 10);
  }
  assert.equal((await L.plan('', 'not a backup at all', PW)).code, 'not-json');
  assert.equal((await L.plan('', '   ', PW)).code, 'empty');
});

test('a backup without an Owner account is refused', async () => {
  const v = clone(JSON.parse(TEXT));
  v.users = v.users.filter(u => u.r !== 'owner');
  const r = await L.plan('', JSON.stringify(v), PW);
  assert.equal(r.code, 'no-owner');
});

test('legacy schema: collections and counters added by later builds are missing; they are rebuilt, data is kept', async () => {
  const v = clone(JSON.parse(TEXT));
  const idx = v.users.findIndex(u => u.r === 'owner');
  const unwrapped = await L._test.unwrapDek(v, PW, idx);
  const opened = await L._test.openDatabase(v, unwrapped.raw);
  const db = opened.db;
  delete db.returns;
  delete db.salary;
  delete db.cats;
  delete db.seq;
  const legacy = await L._test.reseal(v, opened.dek, db);

  const r = await L.plan('', legacy, PW);
  assert.equal(r.ok, true, r.message);
  assert.ok(r.changes.some(c => c.includes('"returns"')));
  assert.ok(r.changes.some(c => c.includes('"salary"')));
  assert.ok(r.changes.some(c => c.includes('categories')));
  assert.ok(r.changes.some(c => c.includes('counter')));
  assert.equal(r.summary.sales, EXPECTED.sales, 'sales are kept');
  assert.equal(r.summary.salesTotal, EXPECTED.salesTotal, 'totals are kept');
  assert.equal(r.summary.productUnits, EXPECTED.productUnits, 'stock is kept');
  assert.notEqual(r.text, legacy.trim(), 'the migrated vault is re-sealed');

  const again = await L.plan('', r.text, PW);
  assert.equal(again.ok, true);
  assert.deepEqual(again.changes, [], 'migration is idempotent: a second pass changes nothing');
});

test('existing shop data on the device is never replaced by a restore', async () => {
  const r = await L.plan('{"v":1,"shop":"Existing shop"}', TEXT, PW);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'device-has-data');
});

test('commit writes the vault in durable steps and records the previous vault for rollback', async () => {
  const store = memStore({ vault: 'PREVIOUS' });
  const r = await L.commit(store, TEXT, 'PREVIOUS');
  assert.equal(r.ok, true);
  assert.equal(store.get('vault'), TEXT);
  assert.equal(store.get(L.KEYS.previous), 'PREVIOUS');
  assert.equal(store.get(L.KEYS.state), 'done');
});

test('an interrupted commit rolls the previous vault back and reports it', async () => {
  const store = memStore({ vault: 'PREVIOUS' }, 'vault');
  const r = await L.commit(store, TEXT, 'PREVIOUS');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'restore-failed');
  assert.equal(store.get('vault'), 'PREVIOUS', 'previous data is intact');
  assert.equal(store.get(L.KEYS.state), 'rolled-back');
});

test('after a crash in the middle of a restore, startup puts the previous vault back', async () => {
  const store = memStore({ vault: 'HALF-WRITTEN', [L.KEYS.state]: 'writing', [L.KEYS.previous]: 'PREVIOUS' });
  const r = await L.recoverInterrupted(store);
  assert.equal(r.recovered, true);
  assert.match(r.message, /previous data/);
  assert.equal(store.get('vault'), 'PREVIOUS');
  assert.equal(store.get(L.KEYS.state), 'rolled-back');
});

test('startup does nothing when no restore was in progress', async () => {
  const store = memStore({ vault: 'CURRENT', [L.KEYS.state]: 'done', [L.KEYS.previous]: 'OLD' });
  const r = await L.recoverInterrupted(store);
  assert.equal(r.recovered, false);
  assert.equal(store.get('vault'), 'CURRENT');
});

const USER_BACKUP = path.join(FIX, 'USER-PROVIDED', 'backup.txt');
const USER_PASSWORD = process.env.LEGACY_USER_BACKUP_PASSWORD || '';
test('genuine v9 backup.txt from a real shop', {
  skip: fs.existsSync(USER_BACKUP) && USER_PASSWORD ? false
    : 'BLOCKED: no genuine v9 backup.txt was supplied. Place it at tests/fixtures/legacy-v9/USER-PROVIDED/backup.txt and set LEGACY_USER_BACKUP_PASSWORD for this run.'
}, async () => {
  const r = await L.plan('', fs.readFileSync(USER_BACKUP, 'utf8'), USER_PASSWORD);
  assert.equal(r.ok, true, r.message);
  assert.ok(r.summary.products >= 0 && r.summary.sales >= 0);
});
