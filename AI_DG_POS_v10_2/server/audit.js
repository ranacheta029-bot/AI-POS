'use strict';
const { sha256hex } = require('./crypto');

const GENESIS = 'GENESIS';

function hashRow(prevHash, row) {
  return sha256hex(`${prevHash}|${row.ts}|${row.actor}|${row.action}|${row.detail}`);
}

function appendAudit(db, actor, action, detail = '') {
  const last = db.prepare('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1').get();
  const prevHash = last ? last.hash : GENESIS;
  const row = { ts: Date.now(), actor: String(actor).slice(0, 64), action: String(action).slice(0, 64), detail: String(detail).slice(0, 300) };
  const hash = hashRow(prevHash, row);
  db.prepare('INSERT INTO audit (ts, actor, action, detail, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.ts, row.actor, row.action, row.detail, prevHash, hash);
}

// Recomputes the whole chain. Returns the first broken sequence number, or null when intact.
function verifyAudit(db) {
  let prev = GENESIS;
  let count = 0;
  for (const r of db.prepare('SELECT * FROM audit ORDER BY seq ASC').all()) {
    count++;
    if (r.prev_hash !== prev || hashRow(prev, r) !== r.hash) {
      return { ok: false, count, brokenAt: r.seq };
    }
    prev = r.hash;
  }
  return { ok: true, count, brokenAt: null };
}

module.exports = { appendAudit, verifyAudit };
