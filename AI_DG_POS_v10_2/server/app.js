'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const helmet = require('helmet');
const { loadConfig } = require('./config');
const { loadMasterKey, deriveSubkey, openJSON } = require('./crypto');
const { openDatabase } = require('./db');
const { appendAudit, verifyAudit } = require('./audit');
const { createRateLimiter, originGuard, jsonOnly, errorHandler } = require('./security');
const { createAuth, UNSAFE } = require('./auth');
const { createEventStore } = require('./events');
const { Guardian } = require('./guardian');
const { createGmailService, GmailError } = require('./gmail');
const { createWebAuthn } = require('./webauthn');
const { createBackups, ID_RE } = require('./backup');
const { createProducts, BARCODE_RE } = require('./products');
const { pktDay, addDays } = require('./time');
const { createStock } = require('./stock');
const { registerStockRoutes } = require('./stock-routes');

const INCIDENT_ID_RE = /^INC-[A-Z0-9]{4,20}-[A-F0-9]{6}$/;

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob: data: about:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function createServer(overrides = {}) {
  const cfg = loadConfig(overrides);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const clock = overrides.clock || Date.now;
  const fetchImpl = overrides.fetch || globalThis.fetch;
  const master = loadMasterKey(cfg);
  const dbKey = deriveSubkey(master, 'db-field');
  const backupKey = deriveSubkey(master, 'backup');
  const db = openDatabase(path.join(cfg.dataDir, 'amh.sqlite'));

  const sseClients = new Set();
  let lastEmailAlertAt = 0;

  const broadcast = (name, data) => {
    const frame = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) res.write(frame);
  };

  // The incident notifier is wired after gmail exists; the closure reads it lazily.
  let gmail = null;
  const guardian = new Guardian({
    db, dbKey, dataDir: cfg.dataDir, cfg, clock,
    onIncident: incident => {
      broadcast('incident', incident);
      if (incident.severity === 'high' && gmail && clock() - lastEmailAlertAt > 10 * 60e3) {
        const s = gmail.settings();
        if (s.recipients.length && s.enabled) {
          lastEmailAlertAt = clock();
          gmail.sendWithRetry({
            to: s.recipients,
            subject: `[AI DG POS] High-risk alert ${incident.id}`,
            text: `${incident.summary}\n\nSeverity: ${incident.severity}\nTime (PKT): ${pktDay(incident.ts)}\nOpen the Security Center in AI DG POS to review and acknowledge.`,
            html: `<p><b>High-risk alert</b> (${incident.id})</p><p>${incident.summary.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</p><p>Open the Security Center in AI DG POS to review and acknowledge.</p>`,
          }, 2).catch(e => console.error('[guardian] alert email failed:', e.message));
        }
      }
    },
  });
  const eventStore = createEventStore({ db, dbKey, guardian, clock });
  guardian.loadHistory(row => {
    try { return eventStore.decryptRow(row); } catch (e) { return null; }
  });
  gmail = createGmailService({ db, dbKey, cfg, eventStore, clock, fetchImpl });
  const auth = createAuth({
    db, cfg, clock,
    onLoginFailure: username => eventStore.record(username, 'login_fail', { method: 'password' }),
  });
  const webauthn = createWebAuthn({ db, cfg, auth, clock });
  const backups = createBackups({ db, cfg, backupKey, clock });
  const products = createProducts({ db, cfg, fetchImpl, clock });

  const rl = { auth: 20, api: 600, events: 1200, lookup: 60, ...(overrides.rateLimits || {}) };
  const limiters = {
    auth: createRateLimiter({ windowMs: 60e3, max: rl.auth, name: 'auth' }),
    api: createRateLimiter({ windowMs: 60e3, max: rl.api, name: 'api' }),
    events: createRateLimiter({ windowMs: 60e3, max: rl.events, name: 'events' }),
    lookup: createRateLimiter({ windowMs: 60e3, max: rl.lookup, name: 'lookup' }),
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(helmet({
    contentSecurityPolicy: false, // the explicit CSP header is set below

    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity: cfg.secureCookies ? { maxAge: 31536000, includeSubDomains: true } : false,
    xFrameOptions: { action: 'deny' },
  }));
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(self)');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(originGuard(cfg));
  app.use(jsonOnly);
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use(auth.attachSession);

  const router = express.Router();
  router.get('/api/health', (req, res) => res.json({ ok: true, time: new Date(clock()).toISOString() }));
  auth.routes(router, limiters);
  webauthn.routes(router, limiters, auth.requireSession);

  const stock = createStock({ db, clock });
  registerStockRoutes({ router, auth, limiters, stock });

  router.post('/api/events', auth.requireSession(), limiters.events, (req, res) => {
    res.json(eventStore.ingest(req.session.username, req.body));
  });

  // AI Guardian (owner only)
  const owner = auth.requireSession(['owner']);
  router.get('/api/guardian/status', owner, (req, res) => res.json(guardian.status()));
  router.get('/api/guardian/incidents', owner, (req, res) => res.json({ incidents: guardian.listIncidents(100) }));
  router.post('/api/guardian/incidents/:id/ack', owner, (req, res) => {
    if (!INCIDENT_ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid incident id.' });
    const ok = guardian.acknowledge(req.params.id);
    if (ok) appendAudit(db, req.session.username, 'incident_ack', req.params.id);
    return res.status(ok ? 200 : 404).json({ ok });
  });
  router.get('/api/guardian/incidents/:id/file', owner, (req, res) => {
    if (!INCIDENT_ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid incident id.' });
    const file = path.join(cfg.dataDir, 'incidents', `${req.params.id}.json.enc`);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Incident file not found.' });
    const details = openJSON(dbKey, fs.readFileSync(file), req.params.id);
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.json"`);
    return res.json(details);
  });
  router.get('/api/guardian/stream', owner, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\n\n');
    sseClients.add(res);
    const keepalive = setInterval(() => {
      if (!auth.loadSession(req)) { res.end(); return; }
      res.write(': keepalive\n\n');
    }, 20e3);
    keepalive.unref();
    req.on('close', () => { clearInterval(keepalive); sseClients.delete(res); });
  });

  // Gmail reporting (owner only)
  router.get('/api/gmail/status', owner, (req, res) => res.json(gmail.status()));
  router.get('/api/gmail/oauth/start', owner, (req, res) => {
    if (!cfg.google.clientId || !cfg.google.clientSecret) {
      return res.status(503).json({ error: 'Gmail is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.' });
    }
    const { url } = gmail.startOAuth();
    appendAudit(db, req.session.username, 'gmail_connect_started', '');
    return res.json({ url });
  });
  // Google redirects here without the session cookie (SameSite=Strict); the single-use state value proves the flow.
  router.get('/api/gmail/oauth/callback', async (req, res) => {
    if (req.query.error) return res.redirect(303, '/?gmail=denied');
    try {
      await gmail.completeOAuth(String(req.query.state || ''), String(req.query.code || ''));
      return res.redirect(303, '/?gmail=connected');
    } catch (e) {
      console.error('[gmail] oauth callback failed:', e.message);
      return res.redirect(303, '/?gmail=error');
    }
  });
  router.post('/api/gmail/disconnect', owner, (req, res) => { gmail.disconnect(); res.json({ ok: true }); });
  router.put('/api/gmail/recipients', owner, (req, res) => {
    const list = req.body && Array.isArray(req.body.recipients) ? req.body.recipients : null;
    if (!list) return res.status(400).json({ error: 'Send a list of recipients.' });
    res.json({ recipients: gmail.setRecipients(list) });
  });
  router.put('/api/gmail/enabled', owner, (req, res) => {
    if (typeof (req.body || {}).enabled !== 'boolean') return res.status(400).json({ error: 'Send enabled: true or false.' });
    gmail.setEnabled(req.body.enabled);
    res.json({ ok: true });
  });
  router.post('/api/gmail/test', owner, async (req, res) => {
    try { res.json(await gmail.sendTest()); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });
  router.post('/api/gmail/send-report', owner, async (req, res) => {
    const day = req.body && req.body.day ? String(req.body.day) : addDays(pktDay(clock()), -1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(400).json({ error: 'Use the date format YYYY-MM-DD.' });
    try {
      return res.json(await gmail.sendReportFor(day, { kind: 'manual' }));
    } catch (e) {
      return res.status(e.status || 502).json({ error: e.message });
    }
  });

  // Encrypted server backups (owner only)
  router.get('/api/backups', owner, (req, res) => res.json({ backups: backups.list() }));
  router.post('/api/backups', owner, (req, res) => res.json(backups.create()));
  router.post('/api/backups/:id/drill', owner, (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid backup id.' });
    return res.json(backups.drill(req.params.id));
  });
  router.get('/api/backups/:id/download', owner, (req, res) => {
    const found = backups.fileFor(req.params.id);
    if (!found) return res.status(404).json({ error: 'Backup not found.' });
    appendAudit(db, req.session.username, 'backup_downloaded', found.row.id);
    res.download(found.full, `${found.row.id}.amhbk`);
  });

  router.get('/api/audit/verify', owner, (req, res) => res.json(verifyAudit(db)));

  // Barcode product lookup (any signed-in user)
  router.get('/api/products/:barcode', auth.requireSession(), limiters.lookup, async (req, res) => {
    if (!BARCODE_RE.test(req.params.barcode)) return res.status(400).json({ error: 'Invalid barcode.' });
    try {
      return res.json(await products.lookup(req.params.barcode));
    } catch (e) {
      return res.json({ barcode: req.params.barcode, found: false, error: 'Lookup is unavailable right now.' });
    }
  });

  app.use(router);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.get('/', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(cfg.publicDir, 'index.html'));
  });
  app.use(express.static(cfg.publicDir, {
    index: false,
    dotfiles: 'deny',
    setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-store'); },
  }));
  app.use((err, req, res, next) => {
    if (err instanceof GmailError && err.expose !== false) return res.status(err.status || 502).json({ error: err.message });
    return errorHandler(err, req, res, next);
  });

  let server = null;
  const sweep = setInterval(() => {
    try { db.prepare('DELETE FROM sessions WHERE absolute_expires < ?').run(clock()); } catch (e) { /* ignore */ }
  }, 10 * 60e3);
  sweep.unref();

  function listen() {
    return new Promise((resolve, reject) => {
      if (cfg.publicOrigin.startsWith('https://')) {
        if (!cfg.tlsKeyFile || !cfg.tlsCertFile) throw new Error('HTTPS is configured but AMH_TLS_KEY_FILE and AMH_TLS_CERT_FILE are missing.');
        const keyPath = path.resolve(cfg.tlsKeyFile), certPath = path.resolve(cfg.tlsCertFile);
        if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) throw new Error('TLS key or certificate file does not exist.');
        server = https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath), minVersion: 'TLSv1.2' }, app);
      } else { server = http.createServer(app); }
      server.on('error', reject);
      server.listen(cfg.port, cfg.host, () => {
        gmail.start();
        resolve(server.address().port);
      });
    });
  }

  async function close() {
    clearInterval(sweep);
    gmail.stop();
    for (const res of sseClients) res.end();
    sseClients.clear();
    if (server) await new Promise(r => server.close(() => r()));
    db.close();
  }

  return { app, cfg, db, guardian, gmail, backups, products, auth, eventStore, stock, listen, close, _sseClients: sseClients };
}

module.exports = { createServer, CSP, UNSAFE };
