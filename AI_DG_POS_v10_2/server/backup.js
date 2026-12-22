'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');
const { aeadSeal, aeadOpen, sha256hex } = require('./crypto');
const { appendAudit } = require('./audit');

const MAGIC = Buffer.from('AMHBK1\n');
const ID_RE = /^BK-[A-Z0-9]{6,24}-[A-Z0-9]{4,12}$/;
const COUNT_TABLES = ['users', 'events', 'incidents', 'audit', 'mail_log', 'stock_products', 'stock_transactions', 'stock_movements'];

function createBackups({ db, cfg, backupKey, clock = Date.now }) {
  const dir = path.join(cfg.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const insert = db.prepare('INSERT INTO backups (id, created_at, size, sha256, file, counts) VALUES (?, ?, ?, ?, ?, ?)');
  const getRow = db.prepare('SELECT * FROM backups WHERE id = ?');
  const listRows = db.prepare('SELECT id, created_at, size, sha256, counts, last_drill_at, last_drill_result FROM backups ORDER BY created_at DESC LIMIT 50');
  const setDrill = db.prepare('UPDATE backups SET last_drill_at = ?, last_drill_result = ? WHERE id = ?');

  function counts(conn) {
    const out = {};
    for (const t of COUNT_TABLES) out[t] = conn.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return out;
  }

  function newId() {
    const stamp = clock().toString(36).toUpperCase();
    const rnd = require('crypto').randomBytes(3).toString('hex').toUpperCase();
    return `BK-${stamp}-${rnd}`;
  }

  function create() {
    const id = newId();
    const tmp = path.join(dir, `${id}.tmp`);
    db.prepare('VACUUM INTO ?').run(tmp);
    let snapshot;
    try {
      snapshot = fs.readFileSync(tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    const liveCounts = counts(db);
    const blob = aeadSeal(backupKey, zlib.gzipSync(snapshot), id);
    const file = Buffer.concat([MAGIC, blob]);
    const name = `${id}.amhbk`;
    fs.writeFileSync(path.join(dir, name), file, { mode: 0o600 });
    const digest = sha256hex(file);
    insert.run(id, clock(), file.length, digest, name, JSON.stringify(liveCounts));
    appendAudit(db, 'owner', 'backup_created', id);
    return { id, size: file.length, sha256: digest, counts: liveCounts, createdAt: clock() };
  }

  function list() {
    return listRows.all().map(r => ({
      id: r.id, createdAt: r.created_at, size: r.size, sha256: r.sha256,
      counts: JSON.parse(r.counts), lastDrillAt: r.last_drill_at,
      lastDrillResult: r.last_drill_result ? JSON.parse(r.last_drill_result) : null,
    }));
  }

  function fileFor(id) {
    if (!ID_RE.test(String(id))) return null;
    const row = getRow.get(id);
    if (!row) return null;
    const full = path.resolve(dir, row.file);
    if (!full.startsWith(path.resolve(dir) + path.sep)) return null;
    return { row, full };
  }

  // Opens an encrypted backup file in memory and returns the raw SQLite snapshot bytes. Throws on any tampering.
  function unseal(id, file) {
    if (file.length < MAGIC.length + 29 || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('not an AI DG POS backup');
    }
    const gz = aeadOpen(backupKey, file.subarray(MAGIC.length), id);
    return zlib.gunzipSync(gz);
  }

  // Restore drill: restores to a scratch file (never the live database), checks integrity and compares row counts.
  function drill(id) {
    const found = fileFor(id);
    if (!found) return { ok: false, error: 'Backup not found.' };
    const file = fs.readFileSync(found.full);
    if (sha256hex(file) !== found.row.sha256) {
      const result = { ok: false, error: 'Backup file changed after it was made (checksum mismatch).', at: clock() };
      setDrill.run(clock(), JSON.stringify(result), id);
      appendAudit(db, 'owner', 'backup_drill_failed', id);
      return result;
    }
    const scratch = path.join(dir, `${id}.drill.sqlite`);
    try {
      fs.writeFileSync(scratch, unseal(id, file), { mode: 0o600 });
      const conn = new DatabaseSync(scratch, { readOnly: true });
      const integrity = conn.prepare('PRAGMA integrity_check').get().integrity_check;
      const restored = counts(conn);
      conn.close();
      const expected = JSON.parse(found.row.counts);
      const match = COUNT_TABLES.every(t => restored[t] === expected[t]);
      const ok = integrity === 'ok' && match;
      const result = { ok, integrity, rowsMatch: match, restored, at: clock() };
      setDrill.run(clock(), JSON.stringify(result), id);
      appendAudit(db, 'owner', ok ? 'backup_drill_ok' : 'backup_drill_failed', id);
      return result;
    } catch (e) {
      const result = { ok: false, error: 'Backup could not be opened with this server key.', at: clock() };
      setDrill.run(clock(), JSON.stringify(result), id);
      appendAudit(db, 'owner', 'backup_drill_failed', id);
      return result;
    } finally {
      fs.rmSync(scratch, { force: true });
    }
  }

  return { create, list, fileFor, drill, unseal };
}

module.exports = { createBackups, ID_RE, COUNT_TABLES };
