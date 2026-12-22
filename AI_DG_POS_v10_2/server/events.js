'use strict';
const { z } = require('zod');
const crypto = require('crypto');
const { sealJSON, openJSON } = require('./crypto');
const { pktDay } = require('./time');

const EVENT_TYPES = ['sale', 'void', 'purchase', 'expense', 'price_change', 'delete', 'login_fail', 'export', 'backup', 'login'];
const MAX_PAYLOAD_BYTES = 8192;
const MAX_FUTURE_SKEW_MS = 10 * 60e3;

const eventSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_.:-]{6,96}$/, 'Invalid event id'),
  type: z.enum(EVENT_TYPES),
  ts: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()).default({}),
}).strict();

const batchSchema = z.object({ events: z.array(eventSchema).min(1).max(200) }).strict();

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

function createEventStore({ db, dbKey, guardian, clock = Date.now }) {
  const insert = db.prepare('INSERT OR IGNORE INTO events (id, type, actor, ts, day, received_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)');

  function ingest(actor, rawBatch) {
    const parsed = batchSchema.safeParse(rawBatch);
    if (!parsed.success) throw httpError(400, 'Invalid event batch.');
    const now = clock();
    const fresh = [];
    const tx = db.transaction(() => {
      for (const ev of parsed.data.events) {
        const json = JSON.stringify(ev.payload);
        if (json.length > MAX_PAYLOAD_BYTES) throw httpError(413, 'An event is too large.');
        // Future timestamps are clamped so a client cannot push events into the future to dodge reports.
        const ts = ev.ts > now + MAX_FUTURE_SKEW_MS ? now : ev.ts;
        const blob = sealJSON(dbKey, ev.payload, ev.id);
        const r = insert.run(ev.id, ev.type, actor, ts, pktDay(ts), now, blob);
        if (r.changes) fresh.push({ id: ev.id, type: ev.type, actor, ts, payload: ev.payload });
      }
    });
    tx();
    for (const ev of fresh) guardian.observe(ev);
    return { accepted: fresh.length, duplicates: parsed.data.events.length - fresh.length };
  }

  function decryptRow(row) {
    return openJSON(dbKey, row.payload, row.id);
  }

  // All events for one PKT day, decrypted, oldest first.
  function eventsForDay(dayStr) {
    const rows = db.prepare('SELECT id, type, actor, ts, payload FROM events WHERE day = ? ORDER BY ts ASC').all(dayStr);
    return rows.map(r => ({ id: r.id, type: r.type, actor: r.actor, ts: r.ts, payload: decryptRow(r) }));
  }

  // Server-side events (for example failed password attempts) use the same encrypted store and guardian path.
  function record(actor, type, payload = {}, ts = clock()) {
    const now = clock();
    const safeActor = String(actor).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 40);
    const id = `${type}-${safeActor}-${ts}-${crypto.randomBytes(4).toString('hex')}`;
    const r = insert.run(id, type, String(actor), ts, pktDay(ts), now, sealJSON(dbKey, payload, id));
    if (r.changes) guardian.observe({ id, type, actor: String(actor), ts, payload });
    return id;
  }

  function countByType() {
    return db.prepare('SELECT type, COUNT(*) AS n FROM events GROUP BY type').all();
  }

  return { ingest, record, eventsForDay, countByType, decryptRow };
}

module.exports = { createEventStore, EVENT_TYPES, batchSchema, httpError };
