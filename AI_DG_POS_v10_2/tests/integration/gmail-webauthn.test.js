'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, Client, authKeyFor } = require('../helpers/harness');
const { startMockGoogle } = require('../helpers/mock-google');
const { SoftAuthenticator } = require('../helpers/webauthn');
const { pktInstant } = require('../../server/time');

const OWNER_KEY = authKeyFor('Owner', 'Owner#Passw0rd');

async function bootstrap(srv) {
  const owner = new Client(srv.origin);
  const e = await owner.post('/api/auth/enroll', { username: 'Owner', role: 'owner', authKey: OWNER_KEY.toString('base64') }, { csrf: false });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal((await owner.login('Owner', OWNER_KEY)).status, 200);
  return owner;
}

function googleConfig(mock) {
  return {
    clientId: 'test-client',
    clientSecret: 'test-secret',
    authUrl: `${mock.base}/auth`,
    tokenUrl: `${mock.base}/token`,
    apiBase: mock.base,
    scope: 'https://www.googleapis.com/auth/gmail.send',
    retryDelayMs: 1,
  };
}

// Decodes an RFC 2047 encoded-word subject (Q or B encoding) for assertions.
function decodeSubject(raw) {
  // The header may be folded over several lines (RFC 2822 continuation lines start with whitespace).
  const m = raw.match(/^Subject: ((?:.*)(?:\r?\n[ \t].*)*)/m);
  if (!m) return '';
  const joined = m[1].replace(/\r?\n[ \t]+/g, '');
  return joined.replace(/=\?UTF-8\?([BQ])\?([^?]+)\?=/gi, (_, enc, body) => {
    if (enc.toUpperCase() === 'B') return Buffer.from(body, 'base64').toString('utf8');
    return Buffer.from(body.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))), 'binary').toString('utf8');
  });
}

test('Gmail OAuth: start, PKCE-protected callback, status and connected account', async () => {
  const mock = await startMockGoogle();
  const srv = await startServer({ google: googleConfig(mock) });
  try {
    const owner = await bootstrap(srv);
    const start = await owner.get('/api/gmail/oauth/start');
    assert.equal(start.status, 200);
    const url = new URL(start.body.url);
    assert.equal(url.origin + url.pathname, `${mock.base}/auth`);
    assert.equal(url.searchParams.get('redirect_uri'), `${srv.origin}/api/gmail/oauth/callback`);
    assert.equal(url.searchParams.get('access_type'), 'offline');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.send', 'only the send scope is requested');
    const state = url.searchParams.get('state');

    // Google redirects the browser back without the session cookie (SameSite=Strict), so the callback must not need it.
    const back = await new Client(srv.origin).get(`/api/gmail/oauth/callback?code=good-code&state=${state}`);
    assert.equal(back.status, 303);
    assert.equal(back.headers.get('location'), '/?gmail=connected');
    const challenge = url.searchParams.get('code_challenge');
    assert.equal(crypto.createHash('sha256').update(mock.state.lastCodeVerifier).digest('base64url'), challenge, 'PKCE verifier matches the challenge');

    const again = await new Client(srv.origin).get(`/api/gmail/oauth/callback?code=good-code&state=${state}`);
    assert.equal(again.headers.get('location'), '/?gmail=error', 'a state value works once');

    const status = await owner.get('/api/gmail/status');
    assert.equal(status.body.connected, true);
    assert.equal(status.body.account, 'shop@example.com');
    assert.equal(status.body.schedule.time, '05:00');
    assert.equal(status.body.schedule.timeZone, 'Asia/Karachi');
  } finally {
    await srv.stop();
    await mock.close();
  }
});

test('Gmail is refused when Google client credentials are not configured', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const r = await owner.get('/api/gmail/oauth/start');
    assert.equal(r.status, 503);
    assert.match(r.body.error, /GOOGLE_CLIENT_ID/);
  } finally {
    await srv.stop();
  }
});

test('report recipients are validated, de-duplicated and capped', async () => {
  const mock = await startMockGoogle();
  const srv = await startServer({ google: googleConfig(mock) });
  try {
    const owner = await bootstrap(srv);
    const ok = await owner.put('/api/gmail/recipients', { recipients: ['Owner@Example.com', 'owner@example.com'] });
    assert.deepEqual(ok.body.recipients, ['owner@example.com']);
    assert.equal((await owner.put('/api/gmail/recipients', { recipients: ['not-an-email'] })).status, 400);
    assert.equal((await owner.put('/api/gmail/recipients', { recipients: Array.from({ length: 6 }, (_, i) => `a${i}@example.com`) })).status, 400);
    assert.equal((await owner.put('/api/gmail/recipients', { recipients: 'x@example.com' })).status, 400);
  } finally {
    await srv.stop();
    await mock.close();
  }
});

test('the Sales and Purchase report is sent with a CSV attachment and the right subject', async () => {
  const mock = await startMockGoogle();
  const srv = await startServer({ google: googleConfig(mock) });
  try {
    const owner = await bootstrap(srv);
    await connect(owner, srv);
    await owner.put('/api/gmail/recipients', { recipients: ['owner@example.com'] });
    const day = '2026-12-20';
    const at = h => pktInstant(day, h, 0);
    await owner.post('/api/events', {
      events: [
        { id: 'sale-r-1', type: 'sale', ts: at(10), payload: { sale_id: 1, total: 1000, cost: 600, disc: 0, paid: 1000, pm: 'Cash', kind: 'pos', items: [{ n: 'Cable', q: 2, p: 500 }] } },
        { id: 'sale-r-2', type: 'sale', ts: at(12), payload: { sale_id: 2, total: 25000, cost: 20000, disc: 0, paid: 25000, pm: 'Easypaisa', kind: 'mobile', items: [{ n: 'Phone', q: 1, p: 25000 }] } },
        { id: 'buy-r-1', type: 'purchase', ts: at(13), payload: { amount: 8000, model: 'Samsung' } },
      ],
    });
    const r = await owner.post('/api/gmail/send-report', { day });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.summary.sales.count, 2);
    assert.equal(r.body.summary.sales.revenue, 26000);
    const sent = mock.state.sent[mock.state.sent.length - 1];
    assert.equal(sent.to, 'owner@example.com');
    assert.equal(decodeSubject(sent.raw), 'AI DG POS · Daily Sales & Purchase Report · 2026-12-20');
    assert.ok(sent.attachments.includes('sales-purchases-2026-12-20.csv'), `attachments: ${sent.attachments}`);
    assert.match(sent.raw, /Content-Type: text\/html/);
    assert.match(sent.raw, /From: AI DG POS <shop@example\.com>/, 'sender is the connected Gmail account');

    const log = await owner.get('/api/gmail/status');
    assert.equal(log.body.recent[0].status, 'sent');
    assert.equal(log.body.recent[0].report_day, day);
  } finally {
    await srv.stop();
    await mock.close();
  }
});

async function connect(owner, srv) {
  const start = await owner.get('/api/gmail/oauth/start');
  const state = new URL(start.body.url).searchParams.get('state');
  await new Client(srv.origin).get(`/api/gmail/oauth/callback?code=good-code&state=${state}`);
}

// These tests move the server clock by hours or days; session lifetimes are widened so the owner session stays valid.
const LONG_SESSION = { sessionIdleMinutes: 100000, sessionMaxMinutes: 1000000 };

test('transient Gmail errors are retried; revoked access is reported as "connect again"', async () => {
  const mock = await startMockGoogle();
  const srv = await startServer({ google: googleConfig(mock), ...LONG_SESSION });
  try {
    const owner = await bootstrap(srv);
    await connect(owner, srv);
    await owner.put('/api/gmail/recipients', { recipients: ['owner@example.com'] });

    const before = mock.state.sent.length;
    mock.state.failNextSends = 1;
    const retried = await owner.post('/api/gmail/test', {});
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(mock.state.sent.length, before + 1, 'the message is sent once after the retry');

    // Move the clock past the cached access token so the server must refresh it, then revoke the refresh token.
    srv.clock.now += 2 * 3600e3;
    mock.state.revokeRefresh = true;
    const revoked = await owner.post('/api/gmail/test', {});
    assert.ok([400, 502].includes(revoked.status));
    assert.match(revoked.body.error, /Connect Gmail again/);
    const status = await owner.get('/api/gmail/status');
    assert.ok(status.body.recent.some(r => r.status === 'failed'), 'the failure is in the mail log');
    mock.state.revokeRefresh = false;
  } finally {
    await srv.stop();
    await mock.close();
  }
});

test('scheduler sends yesterday’s report at 05:00 PKT once, and catches up after a missed run', async () => {
  const mock = await startMockGoogle();
  const srv = await startServer({ google: googleConfig(mock), ...LONG_SESSION });
  try {
    const owner = await bootstrap(srv);
    await connect(owner, srv);
    await owner.put('/api/gmail/recipients', { recipients: ['owner@example.com'] });
    const sentBefore = mock.state.sent.length;

    srv.clock.now = pktInstant('2026-12-22', 4, 59);
    const early = await srv.gmail.runDue();
    assert.equal(early.ran, false);
    assert.equal(early.reason, 'not yet due');

    srv.clock.now = pktInstant('2026-12-22', 5, 0);
    const due = await srv.gmail.runDue();
    assert.equal(due.ran, true, JSON.stringify(due));
    assert.equal(due.day, '2026-12-21', 'the 05:00 report covers the previous PKT day');
    assert.equal(mock.state.sent.length, sentBefore + 1);

    const again = await srv.gmail.runDue();
    assert.equal(again.ran, false);
    assert.equal(again.reason, 'already sent today');

    // The server was offline at 05:00 on the 23rd and starts at 09:00: the report must still go out.
    srv.clock.now = pktInstant('2026-12-23', 9, 0);
    const caught = await srv.gmail.runDue();
    assert.equal(caught.ran, true);
    assert.equal(caught.day, '2026-12-22');

    // Turning the schedule off stops automatic sends.
    await owner.put('/api/gmail/enabled', { enabled: false });
    srv.clock.now = pktInstant('2026-12-24', 6, 0);
    const off = await srv.gmail.runDue();
    assert.equal(off.ran, false);
    assert.equal(off.reason, 'not configured');
  } finally {
    await srv.stop();
    await mock.close();
  }
});

test('biometric sign-in: WebAuthn registration and assertion with a platform credential', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const auth = new SoftAuthenticator();

    const opts = await owner.post('/api/webauthn/register/options', {});
    assert.equal(opts.status, 200);
    assert.equal(opts.body.rp.id, 'localhost');
    assert.equal(opts.body.authenticatorSelection.userVerification, 'required');
    assert.equal(opts.body.authenticatorSelection.authenticatorAttachment, 'platform');
    const reg = await owner.post('/api/webauthn/register/verify', auth.register({ challenge: opts.body.challenge, origin: srv.origin, rpId: 'localhost' }));
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const creds = await owner.get('/api/webauthn/credentials');
    assert.equal(creds.body.credentials.length, 1);
    assert.equal(creds.body.credentials[0].id, auth.credentialId.toString('base64url'));

    // Sign in on a fresh device session.
    const device = new Client(srv.origin);
    const lo = await device.post('/api/webauthn/login/options', { username: 'Owner' }, { csrf: false });
    assert.equal(lo.status, 200);
    const assertion = auth.assert({ challenge: lo.body.challenge, origin: srv.origin, rpId: 'localhost' });
    const ok = await device.post('/api/webauthn/login/verify', { username: 'Owner', response: assertion }, { csrf: false });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.method, 'webauthn');
    device.csrf = ok.body.csrfToken;
    const me = await device.get('/api/auth/me');
    assert.equal(me.body.username, 'Owner');
    assert.equal(me.body.method, 'webauthn');

    // The same assertion cannot be replayed: its challenge was used once.
    const replay = await new Client(srv.origin).post('/api/webauthn/login/verify', { username: 'Owner', response: assertion }, { csrf: false });
    assert.equal(replay.status, 401);

    // Wrong origin and wrong RP id are refused.
    const lo2 = await new Client(srv.origin).post('/api/webauthn/login/options', { username: 'Owner' }, { csrf: false });
    const evilOrigin = auth.assert({ challenge: lo2.body.challenge, origin: 'http://evil.example', rpId: 'localhost' });
    assert.equal((await new Client(srv.origin).post('/api/webauthn/login/verify', { username: 'Owner', response: evilOrigin }, { csrf: false })).status, 401);
    const lo3 = await new Client(srv.origin).post('/api/webauthn/login/options', { username: 'Owner' }, { csrf: false });
    const evilRp = auth.assert({ challenge: lo3.body.challenge, origin: srv.origin, rpId: 'evil.example' });
    assert.equal((await new Client(srv.origin).post('/api/webauthn/login/verify', { username: 'Owner', response: evilRp }, { csrf: false })).status, 401);

    // A signature counter that does not advance means the key was copied: refuse and audit.
    const lo4 = await new Client(srv.origin).post('/api/webauthn/login/options', { username: 'Owner' }, { csrf: false });
    const cloned = auth.assert({ challenge: lo4.body.challenge, origin: srv.origin, rpId: 'localhost', counter: 1 });
    assert.equal((await new Client(srv.origin).post('/api/webauthn/login/verify', { username: 'Owner', response: cloned }, { csrf: false })).status, 401);
    const audit = srv.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'webauthn_cloned' OR action = 'webauthn_failed'").get().n;
    assert.ok(audit >= 3, 'failed biometric attempts are audited');

    // Unknown users get the same generic answer (no account enumeration).
    const ghost = await new Client(srv.origin).post('/api/webauthn/login/options', { username: 'Nobody' }, { csrf: false });
    assert.equal(ghost.status, 200);
    const ghostTry = await new Client(srv.origin).post('/api/webauthn/login/verify', { username: 'Nobody', response: assertion }, { csrf: false });
    assert.equal(ghostTry.status, 401);

    // Removing the device credential stops biometric sign-in for it.
    const del = await device.del(`/api/webauthn/credentials/${encodeURIComponent(auth.credentialId.toString('base64url'))}`);
    assert.equal(del.status, 200);
    assert.equal((await device.del('/api/webauthn/credentials/bad!')).status, 400);
  } finally {
    await srv.stop();
  }
});

test('staff can not see the owner’s biometric credentials', async () => {
  const srv = await startServer();
  try {
    const owner = await bootstrap(srv);
    const auth = new SoftAuthenticator();
    const opts = await owner.post('/api/webauthn/register/options', {});
    await owner.post('/api/webauthn/register/verify', auth.register({ challenge: opts.body.challenge, origin: srv.origin, rpId: 'localhost' }));
    const aliKey = authKeyFor('Ali', 'Ali#Passw0rd');
    await owner.post('/api/auth/enroll', { username: 'Ali', role: 'employee', authKey: aliKey.toString('base64') });
    const ali = new Client(srv.origin);
    await ali.login('Ali', aliKey);
    const list = await ali.get('/api/webauthn/credentials');
    assert.equal(list.body.credentials.length, 0);
  } finally {
    await srv.stop();
  }
});
