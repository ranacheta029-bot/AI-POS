'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const c = require('../../server/crypto');
const { tempDir } = require('../helpers/harness');
const { openDatabase } = require('../../server/db');
const { appendAudit, verifyAudit } = require('../../server/audit');

const master = crypto.randomBytes(32);

test('AES-256-GCM round trip with associated data', () => {
  const key = c.deriveSubkey(master, 'db-field');
  const blob = c.aeadSeal(key, Buffer.from('{"total":1200}'), 'evt-1');
  assert.equal(c.aeadOpen(key, blob, 'evt-1').toString(), '{"total":1200}');
});

test('tampered ciphertext, wrong key and wrong associated data are all rejected', () => {
  const key = c.deriveSubkey(master, 'db-field');
  const blob = c.aeadSeal(key, Buffer.from('secret'), 'evt-1');
  const flipped = Buffer.from(blob);
  flipped[flipped.length - 1] ^= 0x01;
  assert.throws(() => c.aeadOpen(key, flipped, 'evt-1'));
  assert.throws(() => c.aeadOpen(c.deriveSubkey(master, 'backup'), blob, 'evt-1'));
  assert.throws(() => c.aeadOpen(key, blob, 'evt-2'));
});

test('subkeys are separated by purpose', () => {
  const a = c.deriveSubkey(master, 'db-field');
  const b = c.deriveSubkey(master, 'backup');
  assert.notDeepEqual(a, b);
  assert.equal(a.length, 32);
  assert.deepEqual(c.deriveSubkey(master, 'backup'), b, 'derivation is deterministic');
});

test('scrypt verifier accepts the right secret only and never stores it', () => {
  const secret = crypto.randomBytes(32);
  const stored = c.hashVerifier(secret);
  assert.ok(c.checkVerifier(secret, stored));
  assert.equal(c.checkVerifier(crypto.randomBytes(32), stored), false);
  assert.equal(stored.includes(secret.toString('base64')), false);
  assert.equal(c.checkVerifier(secret, 'not-a-verifier'), false);
});

test('master key: env key must be 32 bytes; a key file is created with 0600 and then reused', () => {
  assert.throws(() => c.loadMasterKey({ masterKeyB64: Buffer.alloc(8).toString('base64'), dataDir: tempDir('mk') }));
  const dir = tempDir('mk2');
  const first = c.loadMasterKey({ masterKeyB64: '', dataDir: dir });
  assert.equal(first.length, 32);
  const mode = fs.statSync(path.join(dir, 'master.key')).mode & 0o777;
  assert.equal(mode, 0o600);
  assert.deepEqual(c.loadMasterKey({ masterKeyB64: '', dataDir: dir }), first);
});

test('audit chain verifies, and detects a modified or deleted row', () => {
  const dir = tempDir('audit');
  const db = openDatabase(path.join(dir, 'a.sqlite'));
  appendAudit(db, 'owner', 'login_ok', 'password');
  appendAudit(db, 'owner', 'enroll', 'created employee');
  appendAudit(db, 'Ali', 'sale', 'S1');
  assert.deepEqual(verifyAudit(db), { ok: true, count: 3, brokenAt: null });
  db.prepare("UPDATE audit SET detail = 'edited' WHERE seq = 2").run();
  assert.equal(verifyAudit(db).ok, false);
  assert.equal(verifyAudit(db).brokenAt, 2);
  db.close();
});

test('audit chain detects a deleted middle row', () => {
  const dir = tempDir('audit2');
  const db = openDatabase(path.join(dir, 'b.sqlite'));
  appendAudit(db, 'owner', 'a', '1');
  appendAudit(db, 'owner', 'b', '2');
  appendAudit(db, 'owner', 'c', '3');
  db.prepare('DELETE FROM audit WHERE seq = 2').run();
  assert.equal(verifyAudit(db).ok, false);
  db.close();
});
