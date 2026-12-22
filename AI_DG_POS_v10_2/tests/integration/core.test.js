'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { startServer, Client, authKeyFor } = require('../helpers/harness');
const { pktInstant } = require('../../server/time');

const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');
const ALI_KEY = authKeyFor('Ali', 'Ali#Passw0rd');

async function bootstrap(srv) {
  const owner = new Client(srv.origin);
  const e = await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  const l = await owner.login('Owner', OWNER_KEY);
  assert.equal(l.status, 200);
  return owner;
}

// Server clock used by the harness starts here; events are stamped on that clock (client and server agree in production).
const SERVER_START = Date.UTC(2026, 11, 21, 6, 0, 0);

function normalSale(i) {
  return {
    id: `sale-n-${i}-${crypto.randomBytes(3).toString('hex')}`,
    type: 'sale',
    ts: SERVER_START - (219 - i) * 60e3, // 220 sales over the previous ~3.6 hours, all in the past
    payload: { sale_id: i, kind: 'pos', total: 900 + (i * 37) % 1400, disc: (i * 11) % 40, paid: 900 + (i * 37) % 1400, pm: i % 3 ? 'Cash' : 'Easypaisa', cost: 600 + (i * 29) % 900, units: 2, lines: 1, items: [{ n: 'Charger', q: 1, p: 900 }] },
  };
}

test('owner bootstrap, login, session and CSRF rules', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const me = await owner.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.role, 'owner');
    assert.ok(me.body.csrfToken);
    const noToken = await owner.request('POST', '/api/events', { body: { events: [] }, csrf: false });
    assert.equal(noToken.status, 403, 'state-changing requests need the CSRF token');
    const out = await owner.logout();
    assert.equal(out.status, 200);
    const after = await owner.get('/api/auth/me');
    assert.equal(after.status, 401, 'logout ends the session on the server');
  } finally {
    await srv.stop();
  }
});

test('employees are enrolled by the owner, sign in, and cannot use owner-only routes', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const enroll = await owner.post('/api/auth/enroll', { username: 'Ali', role: 'employee', authKey: ALI_KEY.toString('base64') });
    assert.equal(enroll.status, 200);
    const ali = new Client(srv.origin);
    assert.equal((await ali.login('Ali', ALI_KEY)).status, 200);
    assert.equal((await ali.get('/api/guardian/status')).status, 403);
    assert.equal((await ali.get('/api/gmail/status')).status, 403);
    assert.equal((await ali.get('/api/backups')).status, 403);
    assert.equal((await ali.get('/api/audit/verify')).status, 403);
    const lookup = await ali.get('/api/products/8901234567890');
    assert.equal(lookup.status, 200, 'staff may look up products');
  } finally {
    await srv.stop();
  }
});

test('events: accepted once, duplicates ignored, future timestamps clamped, bad input rejected', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const batch = [normalSale(1), normalSale(2)];
    const first = await owner.post('/api/events', { events: batch });
    assert.deepEqual(first.body, { accepted: 2, duplicates: 0 });
    const again = await owner.post('/api/events', { events: batch });
    assert.deepEqual(again.body, { accepted: 0, duplicates: 2 }, 'replaying a batch does not double count');

    const future = { id: 'sale-future-1', type: 'sale', ts: srv.clock.now + 86400e3, payload: { total: 500 } };
    await owner.post('/api/events', { events: [future] });
    const row = srv.db.prepare('SELECT ts FROM events WHERE id = ?').get('sale-future-1');
    assert.equal(row.ts, srv.clock.now, 'a timestamp in the future is clamped to the server time');

    assert.equal((await owner.post('/api/events', { events: [{ id: 'bad id!!', type: 'sale', ts: 1 }] })).status, 400);
    assert.equal((await owner.post('/api/events', { events: [{ id: 'sale-x-1', type: 'drop_table', ts: 1 }] })).status, 400);
    assert.equal((await owner.post('/api/events', { events: [{ id: 'sale-x-2', type: 'sale', ts: 1, extra: true }] })).status, 400, 'unknown fields are refused');
    assert.equal((await owner.post('/api/events', { events: [] })).status, 400);
    const big = { id: 'sale-big-1', type: 'sale', ts: 1, payload: { note: 'x'.repeat(9000) } };
    assert.equal((await owner.post('/api/events', { events: [big] })).status, 413);
  } finally {
    await srv.stop();
  }
});

test('AI Guardian raises an incident for an extreme sale, writes an encrypted file, and pushes it to the owner stream', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    await owner.post('/api/auth/enroll', { username: 'Ali', role: 'employee', authKey: ALI_KEY.toString('base64') });
    const ali = new Client(srv.origin);
    await ali.login('Ali', ALI_KEY);

    // Live stream for the owner (server-sent events).
    const stream = await fetch(srv.origin + '/api/guardian/stream', { headers: { Cookie: owner.cookie } });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader();
    let seen = '';
    const readUntil = async (needle, ms = 4000) => {
      const deadline = Date.now() + ms;
      while (!seen.includes(needle) && Date.now() < deadline) {
        const { value, done } = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r({ done: true }), 300))]);
        if (done) continue;
        seen += Buffer.from(value).toString('utf8');
      }
      return seen.includes(needle);
    };

    const normal = Array.from({ length: 220 }, (_, i) => normalSale(i));
    for (let i = 0; i < normal.length; i += 100) {
      const r = await ali.post('/api/events', { events: normal.slice(i, i + 100) });
      assert.equal(r.status, 200);
    }
    const status = await owner.get('/api/guardian/status');
    assert.equal(status.body.models.sale.trained, true, 'sale model learned from the shop history');
    const incidentsBefore = status.body.incidents.total;
    assert.ok(incidentsBefore <= 4, `normal trading raised ${incidentsBefore} alerts`);

    const extreme = { id: 'sale-extreme-1', type: 'sale', ts: srv.clock.now, payload: { sale_id: 999, kind: 'pos', total: 480000, disc: 230000, paid: 0, pm: 'Cash', cost: 610000, units: 1, lines: 1, items: [{ n: 'Gold set', q: 1, p: 480000 }] } };
    const post = await ali.post('/api/events', { events: [extreme] });
    assert.deepEqual(post.body, { accepted: 1, duplicates: 0 });

    const list = await owner.get('/api/guardian/incidents');
    const inc = list.body.incidents.find(i => i.summary.includes('480,000') || i.summary.includes('Unusual sale'));
    assert.ok(inc, 'an incident exists for the extreme sale');
    assert.equal(inc.actor, 'Ali');
    assert.match(inc.summary, /is higher than usual|is more often than usual/, 'the reason is written in plain language');

    assert.ok(await readUntil(`"id":"${inc.id}"`), 'the incident reached the owner event stream');

    const file = await owner.get(`/api/guardian/incidents/${inc.id}/file`);
    assert.equal(file.status, 200);
    assert.equal(file.body.event.id, 'sale-extreme-1');
    assert.ok(Array.isArray(file.body.features) && file.body.features.length === 10);
    const onDisk = fs.readFileSync(path.join(srv.dataDir, 'incidents', `${inc.id}.json.enc`));
    assert.equal(onDisk.includes(Buffer.from('Gold set')), false, 'incident file is encrypted at rest');

    const ack = await owner.post(`/api/guardian/incidents/${inc.id}/ack`, {});
    assert.equal(ack.status, 200);
    const after = await owner.get('/api/guardian/incidents');
    assert.equal(after.body.incidents.find(i => i.id === inc.id).acknowledged, 1);
    await reader.cancel();
  } finally {
    await srv.stop();
  }
});

test('failed password attempts for a real account are recorded as events and feed the Guardian', async () => {
  const srv = await startServer();
  try {
    await bootstrap(srv);
    const bad = new Client(srv.origin);
    for (let i = 0; i < 3; i++) {
      const r = await bad.login('Owner', authKeyFor('Owner', 'wrong-' + i));
      assert.equal(r.status, 401);
    }
    const n = srv.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'login_fail' AND actor = 'Owner'").get().n;
    assert.equal(n, 3);
  } finally {
    await srv.stop();
  }
});

test('encrypted backups: create, list, restore drill passes, tampering is detected, download works', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    await owner.post('/api/events', { events: [normalSale(1), normalSale(2), normalSale(3)] });
    const created = await owner.post('/api/backups', {});
    assert.equal(created.status, 200);
    assert.match(created.body.id, /^BK-[A-Z0-9]+-[A-F0-9]+$/);
    const onDisk = fs.readFileSync(path.join(srv.dataDir, 'backups', `${created.body.id}.amhbk`));
    assert.equal(onDisk.subarray(0, 7).toString(), 'AMHBK1\n');
    assert.equal(onDisk.includes(Buffer.from('Charger')), false, 'backup contents are encrypted');

    const list = await owner.get('/api/backups');
    assert.equal(list.body.backups.length, 1);

    const drill = await owner.post(`/api/backups/${created.body.id}/drill`, {});
    assert.equal(drill.body.ok, true, JSON.stringify(drill.body));
    assert.equal(drill.body.integrity, 'ok');
    assert.equal(drill.body.rowsMatch, true);
    assert.equal(drill.body.restored.events, created.body.counts.events);

    const dl = await owner.get(`/api/backups/${created.body.id}/download`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition'), /\.amhbk/);

    // Tamper with one byte of the stored backup: the drill must refuse it.
    const file = path.join(srv.dataDir, 'backups', `${created.body.id}.amhbk`);
    const bytes = fs.readFileSync(file);
    bytes[bytes.length - 5] ^= 0xff;
    fs.writeFileSync(file, bytes);
    const tampered = await owner.post(`/api/backups/${created.body.id}/drill`, {});
    assert.equal(tampered.body.ok, false);
    assert.match(tampered.body.error, /checksum/i);

    assert.equal((await owner.post('/api/backups/BK-../drill', {})).status, 400, 'path-like ids are refused');
  } finally {
    await srv.stop();
  }
});

test('product lookup: found, cached on second call, invalid barcode refused, offline mode', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('8901234567890')) {
      return new Response(JSON.stringify({ status: 1, product: { product_name: 'Test Cola 500ml', brands: 'Acme', categories: 'Beverages, Sodas', quantity: '500 ml' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const srv = await startServer({ fetch: fakeFetch });
  try {
    const owner = await bootstrap(srv);
    const hit = await owner.get('/api/products/8901234567890');
    assert.equal(hit.body.found, true);
    assert.equal(hit.body.name, 'Test Cola 500ml');
    assert.equal(hit.body.source, 'Open Food Facts');
    const cached = await owner.get('/api/products/8901234567890');
    assert.equal(cached.body.cached, true);
    assert.equal(calls.length, 1, 'second lookup is served from the cache');
    const miss = await owner.get('/api/products/0000000000001');
    assert.equal(miss.body.found, false);
    assert.equal((await owner.get('/api/products/%3Cscript%3E')).status, 400);
  } finally {
    await srv.stop();
  }
  const offline = await startServer({ fetch: fakeFetch, offline: true });
  try {
    const owner = await bootstrap(offline);
    const r = await owner.get('/api/products/8901234567890');
    assert.equal(r.body.found, false, 'offline mode makes no external calls');
  } finally {
    await offline.stop();
  }
});

test('audit log verifies over HTTP and reports tampering', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    await owner.post('/api/events', { events: [normalSale(1)] });
    assert.equal((await owner.get('/api/audit/verify')).body.ok, true);
    srv.db.prepare("UPDATE audit SET detail = 'tampered' WHERE seq = 1").run();
    const v = await owner.get('/api/audit/verify');
    assert.equal(v.body.ok, false);
    assert.equal(v.body.brokenAt, 1);
  } finally {
    await srv.stop();
  }
});
