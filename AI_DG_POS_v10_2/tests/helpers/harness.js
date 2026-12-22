'use strict';
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { start } = require('../../server');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function tempDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `amh-${label}-`));
}

// Shared test master key so tests are deterministic and never touch a real key file.
const MASTER_KEY_B64 = crypto.randomBytes(32).toString('base64');

async function startServer(overrides = {}) {
  const port = overrides.port || (await freePort());
  const dataDir = overrides.dataDir || tempDir('data');
  const clock = { now: Date.UTC(2026, 11, 21, 6, 0, 0) }; // 11:00 PKT
  // Defaults first, caller overrides second, the allocated port last (so an explicit undefined cannot override it).
  const srv = await start({
    dataDir,
    masterKeyB64: MASTER_KEY_B64,
    clock: () => clock.now,
    retryDelayMs: 1,
    ...overrides,
    port,
  });
  srv.clock = clock;
  srv.dataDir = dataDir;
  srv.origin = `http://localhost:${srv.port}`;
  return srv;
}

// Minimal HTTP client that behaves like a browser tab: it stores the session cookie and the CSRF token.
class Client {
  constructor(base, { origin } = {}) {
    this.base = base;
    this.cookie = null;
    this.csrf = null;
    this.origin = origin;
  }

  async request(method, url, { body, headers = {}, raw, csrf = true } = {}) {
    const h = { Accept: 'application/json', ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (this.origin) h.Origin = this.origin;
    if (csrf && this.csrf && method !== 'GET') h['X-CSRF-Token'] = this.csrf;
    let payload;
    if (raw !== undefined) {
      payload = raw;
    } else if (body !== undefined) {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(this.base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const m = setCookie.match(/amh_sid=([^;]*)/);
      if (m) this.cookie = m[1] ? `amh_sid=${m[1]}` : null;
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
    return { status: res.status, headers: res.headers, body: json, text, setCookie };
  }

  get(url, opts) { return this.request('GET', url, opts); }
  post(url, body, opts = {}) { return this.request('POST', url, { ...opts, body }); }
  put(url, body, opts = {}) { return this.request('PUT', url, { ...opts, body }); }
  del(url, opts) { return this.request('DELETE', url, opts); }

  // Signs in with a derived auth key (the same value the browser computes from the password).
  async login(username, authKey) {
    const r = await this.post('/api/auth/login', { username, authKey: authKey.toString('base64') }, { csrf: false });
    if (r.status === 200) this.csrf = r.body.csrfToken;
    return r;
  }

  async logout() {
    return this.post('/api/auth/logout', {});
  }
}

// Stable account key for tests (the app derives this from the password with PBKDF2 600k).
function authKeyFor(username, password) {
  return crypto.pbkdf2Sync(password, `test:${username}`, 1000, 32, 'sha256');
}

module.exports = { freePort, startServer, Client, authKeyFor, tempDir, MASTER_KEY_B64 };
