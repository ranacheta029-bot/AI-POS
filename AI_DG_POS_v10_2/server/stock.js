'use strict';
// Central stock ledger. Each product has one authoritative quantity. It changes only through atomic transactions:
// a transaction either applies every line or none, and a repeated idempotency key returns the stored answer.
// Every change is written to the movement ledger, and the ledger must always add up to the current quantity.
const crypto = require('crypto');
const { appendAudit } = require('./audit');

function requestHash(kind, reason, lines) {
  const canon = lines
    .map(l => ({ p: l.productId, q: l.qty === undefined ? null : l.qty, d: l.delta === undefined ? null : l.delta, v: l.expectedVersion === undefined ? null : l.expectedVersion }))
    .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
  return crypto.createHash('sha256').update(JSON.stringify({ kind, reason: reason || '', lines: canon })).digest('hex');
}

function plannedDelta(kind, line) {
  if (kind === 'sale') return -line.qty;
  if (kind === 'purchase') return line.qty;
  return line.delta; // adjust
}

function createStock({ db, clock = Date.now }) {
  const stmt = {
    product: db.prepare('SELECT * FROM stock_products WHERE id = ?'),
    setQty: db.prepare('UPDATE stock_products SET qty = ?, version = version + 1, updated_at = ? WHERE id = ?'),
    insertProduct: db.prepare('INSERT INTO stock_products (id, name, barcode, sale_price, cost_price, qty, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)'),
    updateProduct: db.prepare('UPDATE stock_products SET name = COALESCE(?, name), barcode = COALESCE(?, barcode), sale_price = COALESCE(?, sale_price), cost_price = COALESCE(?, cost_price), updated_at = ? WHERE id = ?'),
    snapshot: db.prepare('SELECT id, name, barcode, sale_price, cost_price, qty, version FROM stock_products ORDER BY name, id'),
    tx: db.prepare('SELECT * FROM stock_transactions WHERE idem_key = ?'),
    insertTx: db.prepare('INSERT INTO stock_transactions (idem_key, kind, status, actor, device_id, request_hash, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    insertMove: db.prepare('INSERT INTO stock_movements (idem_key, product_id, delta, qty_after, created_at) VALUES (?, ?, ?, ?, ?)'),
    device: db.prepare('SELECT * FROM stock_devices WHERE id = ?'),
    insertDevice: db.prepare('INSERT INTO stock_devices (id, name, approved_by, approved_at, revoked, last_seen) VALUES (?, ?, ?, ?, 0, ?)'),
    reapproveDevice: db.prepare('UPDATE stock_devices SET revoked = 0, name = ?, approved_by = ?, approved_at = ? WHERE id = ?'),
    revokeDevice: db.prepare('UPDATE stock_devices SET revoked = 1 WHERE id = ?'),
    touchDevice: db.prepare('UPDATE stock_devices SET last_seen = ? WHERE id = ?'),
    devices: db.prepare('SELECT id, name, approved_by, approved_at, revoked, last_seen FROM stock_devices ORDER BY approved_at, id'),
    getSetting: db.prepare('SELECT value FROM stock_settings WHERE key = ?'),
    setSetting: db.prepare('INSERT INTO stock_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    recent: db.prepare('SELECT idem_key, kind, status, actor, device_id, created_at, result FROM stock_transactions ORDER BY created_at DESC, rowid DESC LIMIT ?'),
    ledger: db.prepare('SELECT p.id, p.qty, COALESCE(SUM(m.delta), 0) AS moved FROM stock_products p LEFT JOIN stock_movements m ON m.product_id = p.id GROUP BY p.id ORDER BY p.id'),
  };

  function allowNegative() {
    const row = stmt.getSetting.get('allow_negative');
    return !!row && row.value === '1';
  }

  function setPolicy({ allowNegative: allow, actor }) {
    db.transaction(() => {
      stmt.setSetting.run('allow_negative', allow ? '1' : '0');
      appendAudit(db, actor, 'stock_policy', `negative stock ${allow ? 'allowed' : 'refused'}`);
    })();
    return { allowNegative: !!allow };
  }

  // A terminal may act only when the Owner has approved it and has not revoked it.
  function deviceStatus(id) {
    const row = stmt.device.get(id);
    if (!row) return { ok: false, error: 'This terminal is not approved yet. Ask the Owner to approve it.' };
    if (row.revoked) return { ok: false, error: 'This terminal was revoked by the Owner.' };
    stmt.touchDevice.run(clock(), id);
    return { ok: true };
  }

  function approveDevice({ id, name, approver }) {
    return db.transaction(() => {
      const existing = stmt.device.get(id);
      if (existing && !existing.revoked) return { ok: false, status: 409, error: 'This terminal is already approved.' };
      if (existing) stmt.reapproveDevice.run(name, approver, clock(), id);
      else stmt.insertDevice.run(id, name, approver, clock(), clock());
      appendAudit(db, approver, 'stock_device_approved', `${id.slice(0, 12)} ${name.slice(0, 40)}`);
      return { ok: true };
    })();
  }

  function revokeDevice({ id, approver }) {
    return db.transaction(() => {
      const r = stmt.revokeDevice.run(id);
      if (r.changes) appendAudit(db, approver, 'stock_device_revoked', id.slice(0, 12));
      return r.changes > 0;
    })();
  }

  function listDevices() {
    return stmt.devices.all().map(d => ({ id: d.id, name: d.name, approvedBy: d.approved_by, approvedAt: d.approved_at, revoked: !!d.revoked, lastSeen: d.last_seen }));
  }

  function createProduct({ id, name, barcode, salePrice, costPrice, openingQty, actor }) {
    return db.transaction(() => {
      const now = clock();
      stmt.insertProduct.run(id, name, barcode || null, salePrice, costPrice, openingQty, now, now);
      if (openingQty > 0) {
        const key = `opening-${id}`;
        const result = { status: 'applied', idempotencyKey: key, kind: 'opening', lines: [{ productId: id, delta: openingQty, qtyAfter: openingQty, version: 1 }], negative: false };
        stmt.insertTx.run(key, 'opening', 'applied', actor, 'owner-console', requestHash('opening', '', [{ productId: id, delta: openingQty }]), JSON.stringify(result), now);
        stmt.insertMove.run(key, id, openingQty, openingQty, now);
      }
      appendAudit(db, actor, 'stock_product_created', `${id.slice(0, 8)} ${name.slice(0, 60)}`);
      return { id };
    })();
  }

  // Prices and names only. Quantities change through transactions, never through this call.
  function updateProduct({ id, name, barcode, salePrice, costPrice, actor }) {
    return db.transaction(() => {
      const before = stmt.product.get(id);
      if (!before) return false;
      stmt.updateProduct.run(name ?? null, barcode ?? null, salePrice ?? null, costPrice ?? null, clock(), id);
      appendAudit(db, actor, 'stock_product_updated', id.slice(0, 8));
      return true;
    })();
  }

  function snapshot() {
    return stmt.snapshot.all().map(r => ({ id: r.id, name: r.name, barcode: r.barcode, salePrice: r.sale_price, costPrice: r.cost_price, qty: r.qty, version: r.version }));
  }

  // The whole transaction runs inside one database transaction (BEGIN IMMEDIATE), so concurrent requests cannot interleave.
  function apply({ kind, idempotencyKey, lines, reason, actor, deviceId }) {
    const hash = requestHash(kind, reason, lines);
    return db.transaction(() => {
      const prior = stmt.tx.get(idempotencyKey);
      if (prior) {
        if (prior.request_hash !== hash) return { code: 422, body: { error: 'This idempotency key was already used for a different request.' } };
        const stored = JSON.parse(prior.result);
        return prior.status === 'applied'
          ? { code: 200, body: { ...stored, status: 'duplicate', originalStatus: 'applied' } }
          : { code: 409, body: { ...stored, status: 'rejected-duplicate', originalStatus: 'rejected' } };
      }
      // A transaction may name the same product twice: the deltas are added before the check.
      const per = new Map();
      for (const line of lines) {
        const cur = per.get(line.productId) || { delta: 0, expectedVersion: undefined };
        cur.delta += plannedDelta(kind, line);
        if (line.expectedVersion !== undefined) cur.expectedVersion = line.expectedVersion;
        per.set(line.productId, cur);
      }
      const now = clock();
      const conflicts = [];
      const plan = [];
      for (const [productId, p] of per) {
        const row = stmt.product.get(productId);
        if (!row) { conflicts.push({ productId, reason: 'unknown-product' }); continue; }
        if (p.expectedVersion !== undefined && p.expectedVersion !== row.version) {
          conflicts.push({ productId, reason: 'version-changed', currentVersion: row.version, expectedVersion: p.expectedVersion });
          continue;
        }
        const next = row.qty + p.delta;
        if (next < 0 && !allowNegative()) {
          conflicts.push({ productId, reason: 'insufficient-stock', available: row.qty, requested: -p.delta });
          continue;
        }
        plan.push({ productId, row, delta: p.delta, next });
      }
      if (conflicts.length) {
        // A rejection is recorded too, so a retry gets the same answer and nothing changes.
        const result = { status: 'rejected', idempotencyKey, kind, conflicts };
        stmt.insertTx.run(idempotencyKey, kind, 'rejected', actor, deviceId, hash, JSON.stringify(result), now);
        appendAudit(db, actor, 'stock_rejected', `${kind} ${idempotencyKey.slice(0, 16)} ${conflicts[0].reason}`);
        return { code: 409, body: result };
      }
      const outLines = [];
      for (const s of plan) {
        stmt.setQty.run(s.next, now, s.productId);
        stmt.insertMove.run(idempotencyKey, s.productId, s.delta, s.next, now);
        outLines.push({ productId: s.productId, delta: s.delta, qtyAfter: s.next, version: s.row.version + 1 });
      }
      const negative = outLines.some(l => l.qtyAfter < 0);
      const result = { status: 'applied', idempotencyKey, kind, lines: outLines, negative };
      stmt.insertTx.run(idempotencyKey, kind, 'applied', actor, deviceId, hash, JSON.stringify(result), now);
      appendAudit(db, actor, `stock_${kind}`, `${idempotencyKey.slice(0, 16)} ${outLines.map(l => `${l.productId.slice(0, 8)}:${l.delta}`).join(' ')}`.slice(0, 300));
      return { code: 201, body: result };
    })();
  }

  function recent(limit = 50) {
    return stmt.recent.all(Math.min(500, Math.max(1, Number(limit) || 50))).map(r => ({
      idempotencyKey: r.idem_key, kind: r.kind, status: r.status, actor: r.actor, deviceId: r.device_id, createdAt: r.created_at, result: JSON.parse(r.result),
    }));
  }

  // For every product: the ledger must add up to the current quantity.
  function ledgerCheck() {
    return stmt.ledger.all().map(r => ({ id: r.id, qty: r.qty, movedSum: r.moved, consistent: r.qty === r.moved }));
  }

  return {
    allowNegative, setPolicy, deviceStatus, approveDevice, revokeDevice, listDevices,
    createProduct, updateProduct, snapshot, apply, recent, ledgerCheck,
  };
}

module.exports = { createStock };
