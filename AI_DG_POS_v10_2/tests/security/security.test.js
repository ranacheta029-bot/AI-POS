'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, Client, authKeyFor, tempDir } = require('../helpers/harness');

const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');
const ALI_KEY = authKeyFor('Ali', 'Ali#Passw0rd');

async function bootstrap(srv) {
  const owner = new Client(srv.origin);
  const e = await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false });
  assert.equal(e.status, 200);
  assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
  return owner;
}
async function addAli(owner) {
  const r = await owner.post('/api/auth/enroll', { username: 'Ali', role: 'employee', authKey: ALI_KEY.toString('base64') });
  assert.equal(r.status, 200);
  const ali = new Client(owner.base);
  assert.equal((await ali.login('Ali', ALI_KEY)).status, 200);
  return ali;
}

test('response headers: strict CSP, no sniffing, no framing, no referrer leaks, no server banner', async () => {
  const srv = await startServer();
  try {
    const page = await fetch(srv.origin + '/');
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(page.headers.get('permissions-policy'), /camera=\(self\)/);
    assert.match(page.headers.get('permissions-policy'), /microphone=\(\)/);
    assert.equal(page.headers.get('x-powered-by'), null);
    assert.equal(page.headers.get('strict-transport-security'), null, 'no HSTS over plain http');
    assert.equal(page.headers.get('cache-control'), 'no-store', 'the app page is never cached');
    const api = await fetch(srv.origin + '/api/health');
    assert.equal(api.headers.get('cache-control'), 'no-store');
  } finally {
    await srv.stop();
  }
});

test('HSTS and Secure cookies are used when the server is configured for https', async () => {
  const srv = await startServer({ publicOrigin: 'https://shop.example:8443', port: undefined });
  try {
    const health = await fetch(`http://localhost:${srv.port}/api/health`);
    assert.match(health.headers.get('strict-transport-security') || '', /max-age=31536000/);
    const owner = new Client(`http://localhost:${srv.port}`, { origin: 'https://shop.example:8443' });
    const r = await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false });
    assert.equal(r.status, 200);
    const login = await owner.login('Owner', OWNER_KEY);
    assert.equal(login.status, 200);
    assert.match(login.setCookie, /HttpOnly/);
    assert.match(login.setCookie, /SameSite=Strict/);
    assert.match(login.setCookie, /Path=\//);
    assert.match(login.setCookie, /Secure/);
  } finally {
    await srv.stop();
  }
});

test('login errors are generic: wrong password and unknown user look identical', async () => {
  const srv = await startServer();
  try {
    await bootstrap(srv);
    const c = new Client(srv.origin);
    const wrongPw = await c.login('Owner', authKeyFor('Owner', 'nope'));
    const noUser = await c.login('Nobody', authKeyFor('Nobody', 'nope'));
    assert.equal(wrongPw.status, 401);
    assert.equal(noUser.status, 401);
    assert.equal(wrongPw.body.error, 'Invalid username or password.');
    assert.equal(noUser.body.error, wrongPw.body.error);
    assert.equal(c.cookie, null, 'no session is created on failure');
  } finally {
    await srv.stop();
  }
});

test('lockout after five failures blocks even the right password for 15 minutes', async () => {
  const srv = await startServer();
  try {
    await bootstrap(srv);
    const c = new Client(srv.origin);
    for (let i = 0; i < 5; i++) assert.equal((await c.login('Owner', authKeyFor('Owner', 'bad' + i))).status, 401);
    const locked = await c.login('Owner', OWNER_KEY);
    assert.equal(locked.status, 401, 'correct password is refused while locked');
    assert.equal(locked.body.error, 'Invalid username or password.', 'the lock is not revealed');
    srv.clock.now += 16 * 60e3;
    assert.equal((await c.login('Owner', OWNER_KEY)).status, 200, 'access returns after the lock expires');
    const audit = srv.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'lockout'").get().n;
    assert.equal(audit, 1);
  } finally {
    await srv.stop();
  }
});

test('sessions rotate on sign-in and die on logout, idle timeout and absolute timeout', async () => {
  const srv = await startServer({ sessionIdleMinutes: 30, sessionMaxMinutes: 120 });
  try {
    const owner = await bootstrap(srv);
    const oldCookie = owner.cookie;
    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    const stale = new Client(srv.origin);
    stale.cookie = oldCookie;
    assert.equal((await stale.get('/api/auth/me')).status, 401, 'a session token cannot be reused after the next sign-in');

    srv.clock.now += 31 * 60e3;
    assert.equal((await owner.get('/api/auth/me')).status, 401, 'idle session expires');

    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    for (let i = 0; i < 4; i++) {
      srv.clock.now += 25 * 60e3; // 100 minutes in total, inside the 120-minute absolute limit
      assert.equal((await owner.get('/api/auth/me')).status, 200, 'activity keeps the session alive');
    }
    srv.clock.now += 25 * 60e3; // 125 minutes: past the absolute limit even though the session is active
    assert.equal((await owner.get('/api/auth/me')).status, 401, 'the absolute limit ends the session even when active');

    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    await owner.logout();
    assert.equal((await owner.get('/api/auth/me')).status, 401, 'logout ends the session on the server');
  } finally {
    await srv.stop();
  }
});

test('state-changing requests need the CSRF token and a same-site origin', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const body = { events: [{ id: 'sale-csrf-1', type: 'sale', ts: srv.clock.now, payload: {} }] };
    assert.equal((await owner.request('POST', '/api/events', { body, csrf: false })).status, 403);
    assert.equal((await owner.request('POST', '/api/events', { body, headers: { 'X-CSRF-Token': 'forged' }, csrf: false })).status, 403);
    const cross = new Client(srv.origin, { origin: 'https://evil.example' });
    cross.cookie = owner.cookie;
    cross.csrf = owner.csrf;
    const blocked = await cross.post('/api/events', body);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, 'Cross-site request blocked.');
    assert.equal((await owner.post('/api/events', body)).status, 200, 'the same origin with the token works');
  } finally {
    await srv.stop();
  }
});

test('input must be JSON, small, and well formed', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const plain = await owner.request('POST', '/api/events', { raw: 'events=1', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(plain.status, 415);
    const broken = await owner.request('POST', '/api/events', { raw: '{"events":', headers: { 'Content-Type': 'application/json' } });
    assert.equal(broken.status, 400);
    assert.equal(broken.body.error, 'Malformed JSON.');
    const huge = await owner.request('POST', '/api/events', { raw: JSON.stringify({ events: [], pad: 'x'.repeat(2 * 1024 * 1024) }), headers: { 'Content-Type': 'application/json' } });
    assert.equal(huge.status, 413);
    const unknown = await owner.get('/api/does-not-exist');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error, 'Not found.');
  } finally {
    await srv.stop();
  }
});

test('staff are kept out of owner-only actions and every refusal is audited', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const ali = await addAli(owner);
    const attempts = [
      () => ali.put('/api/gmail/recipients', { recipients: ['x@example.com'] }),
      () => ali.post('/api/gmail/test', {}),
      () => ali.post('/api/gmail/send-report', {}),
      () => ali.post('/api/backups', {}),
      () => ali.get('/api/guardian/stream'),
      () => ali.post('/api/guardian/incidents/INC-AAAA-BBBBBB/ack', {}),
      () => ali.post('/api/auth/allow-enroll', { username: 'Sara' }),
    ];
    for (const attempt of attempts) assert.equal((await attempt()).status, 403);
    const logged = srv.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'forbidden' AND actor = 'Ali'").get().n;
    assert.ok(logged >= attempts.length);
  } finally {
    await srv.stop();
  }
});

test('account creation cannot be abused: no self-registered owners, approvals are single use', async () => {
  const srv = await startServer();
  try {
    await bootstrap(srv);
    const outsider = new Client(srv.origin);
    const newOwner = await outsider.post('/api/auth/enroll', { username: 'Mallory', role: 'owner', authKey: ALI_KEY.toString('base64') }, { csrf: false });
    assert.equal(newOwner.status, 403, 'a second owner cannot be created without an owner session');
    const takeOver = await outsider.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: ALI_KEY.toString('base64') }, { csrf: false });
    assert.equal(takeOver.status, 403, 'an existing owner cannot be re-keyed by a stranger');
    const unapproved = await outsider.post('/api/auth/enroll', { username: 'Sara', role: 'employee', authKey: ALI_KEY.toString('base64') }, { csrf: false });
    assert.equal(unapproved.status, 403, 'staff cannot register without owner approval');

    const owner = new Client(srv.origin);
    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    assert.equal((await owner.post('/api/auth/allow-enroll', { username: 'Sara' })).status, 200);
    const once = await outsider.post('/api/auth/enroll', { username: 'Sara', role: 'employee', authKey: ALI_KEY.toString('base64') }, { csrf: false });
    assert.equal(once.status, 200);
    const again = await new Client(srv.origin).post('/api/auth/enroll', { username: 'Sara', role: 'employee', authKey: ALI_KEY.toString('base64') }, { csrf: false });
    assert.equal(again.status, 403, 'an approval works once');
  } finally {
    await srv.stop();
  }
});

test('an employee cannot change their own role through enrollment', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const ali = await addAli(owner);
    const promote = await ali.post('/api/auth/enroll', { username: 'Ali', role: 'owner', authKey: ALI_KEY.toString('base64') });
    assert.equal(promote.status, 200, 'an employee may refresh their own secret');
    // A changed secret ends existing sessions, so the employee signs in again with the new key.
    const again = new Client(srv.origin);
    assert.equal((await again.login('Ali', ALI_KEY)).status, 200);
    const me = await again.get('/api/auth/me');
    assert.equal(me.body.role, 'employee', 'but the role never changes');
  } finally {
    await srv.stop();
  }
});

test('injection and traversal attempts are refused cleanly', async () => {
  const srv = await startServer();
  try {
    await bootstrap(srv);
    const c = new Client(srv.origin);
    const sqli = await c.login("' OR 1=1 --", OWNER_KEY);
    assert.equal(sqli.status, 400);
    const badKey = await c.post('/api/auth/login', { username: 'Owner', authKey: '<script>' }, { csrf: false });
    assert.equal(badKey.status, 400);
    const owner = new Client(srv.origin);
    assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
    const traversal = await owner.get('/api/guardian/incidents/..%2F..%2Fetc%2Fpasswd/file');
    assert.equal(traversal.status, 400);
    assert.equal((await owner.get('/api/backups/..%2F..%2Fsecret/download')).status, 404);
    assert.equal((await owner.get('/api/products/..%2Fetc')).status, 400);
    const ev = await owner.post('/api/events', { events: [{ id: "sale-x'; DROP TABLE events;--", type: 'sale', ts: 1 }] });
    assert.equal(ev.status, 400);
    assert.ok(srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'").get(), 'the events table still exists');
  } finally {
    await srv.stop();
  }
});

test('errors never reveal stack traces, file paths or internals', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const samples = [
      await owner.post('/api/events', { events: [{ id: 'x', type: 'bogus', ts: 'nope' }] }),
      await owner.get('/api/guardian/incidents/INC-NOPE/file'),
      await owner.request('POST', '/api/events', { raw: '{bad', headers: { 'Content-Type': 'application/json' } }),
      await owner.get('/api/unknown/route'),
    ];
    for (const r of samples) {
      assert.doesNotMatch(r.text, /\n\s+at /);
      assert.doesNotMatch(r.text, /node_modules|\/home\/|\/tmp\/|C:\\/);
    }
  } finally {
    await srv.stop();
  }
});

test('brute-force protection: the login endpoint is rate limited per address', async () => {
  const srv = await startServer();
  try {
    const c = new Client(srv.origin);
    let limited = null;
    for (let i = 0; i < 30 && !limited; i++) {
      const r = await c.login(`user${i}`, authKeyFor('x', 'y'));
      if (r.status === 429) limited = r;
    }
    assert.ok(limited, 'requests beyond the limit get HTTP 429');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('data at rest is encrypted: sales, incidents and backups never contain plaintext', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const marker = 'SECRET-MARKER-7f3a9c';
    await owner.post('/api/events', { events: [{ id: 'sale-enc-1', type: 'sale', ts: srv.clock.now, payload: { total: 1200, items: [{ n: marker, q: 1, p: 1200 }] } }] });
    const bk = await owner.post('/api/backups', {});
    srv.db.pragma('wal_checkpoint(TRUNCATE)');
    const files = [path.join(srv.dataDir, 'amh.sqlite'), path.join(srv.dataDir, 'backups', `${bk.body.id}.amhbk`)];
    for (const f of files) {
      if (fs.existsSync(f)) assert.equal(fs.readFileSync(f).includes(Buffer.from(marker)), false, `${path.basename(f)} leaks plaintext`);
    }
    const verifier = srv.db.prepare("SELECT verifier FROM users WHERE username = 'Owner'").get().verifier;
    assert.equal(verifier.includes(OWNER_KEY.toString('base64')), false, 'the stored verifier is not the login key');
    assert.match(verifier, /^scrypt\$/);
  } finally {
    await srv.stop();
  }
});

test('the server master key is never written in plaintext when it is supplied by the OS', async () => {
  const dir = tempDir('nomk');
  const srv = await startServer({ dataDir: dir });
  try {
    assert.equal(fs.existsSync(path.join(dir, 'master.key')), false, 'no key file is created when a key is supplied');
  } finally {
    await srv.stop();
  }
});
