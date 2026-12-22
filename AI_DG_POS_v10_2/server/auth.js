'use strict';
const { z } = require('zod');
const { b64u, sha256hex, hashVerifier, checkVerifier, fromB64u } = require('./crypto');
const { appendAudit } = require('./audit');

const COOKIE = 'amh_sid';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const DUMMY_VERIFIER = hashVerifier(Buffer.from('dummy-verifier-never-matches'));

const usernameSchema = z.string().regex(/^[A-Za-z0-9 _.-]{1,64}$/, 'Invalid username');
const authKeySchema = z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'Invalid credential');
const loginSchema = z.object({ username: usernameSchema, authKey: authKeySchema }).strict();
const enrollSchema = z.object({
  username: usernameSchema,
  role: z.enum(['owner', 'employee']),
  authKey: authKeySchema,
}).strict();

function parseCookie(header, name) {
  if (!header) return null;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function timingSafeStringEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  if (x.length !== y.length) return false;
  return require('crypto').timingSafeEqual(x, y);
}

function createAuth({ db, cfg, onLoginFailure, clock = Date.now }) {
  const pendingEnroll = new Map(); // username -> expiry (owner-approved staff enrollment, 24h, single use)

  const getUser = db.prepare('SELECT * FROM users WHERE username = ?');
  const insertSession = db.prepare(`INSERT INTO sessions (id, username, role, csrf, method, ip, created_at, last_seen, absolute_expires)
    VALUES (@id, @username, @role, @csrf, @method, @ip, @now, @now, @absolute)`);
  const getSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const touchSession = db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE id = ?');
  const deleteUserSessions = db.prepare('DELETE FROM sessions WHERE username = ?');

  function setCookie(res, token, maxAgeSec) {
    const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
    if (cfg.secureCookies) parts.push('Secure');
    if (maxAgeSec !== undefined) parts.push(`Max-Age=${maxAgeSec}`);
    res.append('Set-Cookie', parts.join('; '));
  }

  function issueSession(req, res, username, role, method) {
    const old = parseCookie(req.headers.cookie, COOKIE);
    if (old) deleteSession.run(sha256hex(old)); // session rotation prevents fixation
    const token = b64u(require('crypto').randomBytes(32));
    const csrf = b64u(require('crypto').randomBytes(32));
    const now = clock();
    insertSession.run({
      id: sha256hex(token), username, role, csrf, method,
      ip: req.ip || null, now, absolute: now + cfg.sessionMaxMinutes * 60e3,
    });
    setCookie(res, token);
    return csrf;
  }

  function loadSession(req) {
    const token = parseCookie(req.headers.cookie, COOKIE);
    if (!token || token.length > 128) return null;
    const id = sha256hex(token);
    const row = getSession.get(id);
    if (!row) return null;
    const now = clock();
    const idle = now - row.last_seen > cfg.sessionIdleMinutes * 60e3;
    if (idle || now > row.absolute_expires) {
      deleteSession.run(id);
      return null;
    }
    if (now - row.last_seen > 10e3) touchSession.run(now, id);
    return { id, username: row.username, role: row.role, csrf: row.csrf, method: row.method };
  }

  function attachSession(req, _res, next) {
    req.session = loadSession(req);
    next();
  }

  // Guard for protected routes: session required, optional role list, and CSRF check on unsafe methods.
  function requireSession(roles) {
    return function (req, res, next) {
      if (!req.session) return res.status(401).json({ error: 'Please sign in first.' });
      if (roles && !roles.includes(req.session.role)) {
        appendAudit(db, req.session.username, 'forbidden', `${req.method} ${req.path}`);
        return res.status(403).json({ error: 'Only the Owner can do this.' });
      }
      if (UNSAFE.has(req.method) && !timingSafeStringEqual(req.headers['x-csrf-token'], req.session.csrf)) {
        return res.status(403).json({ error: 'Security token missing or expired. Refresh the page.' });
      }
      return next();
    };
  }

  function routes(router, limiters) {
    router.get('/api/auth/me', (req, res) => {
      if (!req.session) return res.status(401).json({ error: 'Not signed in.' });
      return res.json({ username: req.session.username, role: req.session.role, csrfToken: req.session.csrf, method: req.session.method });
    });

    router.post('/api/auth/login', limiters.auth, (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Enter your username and password.' });
      const { username, authKey } = parsed.data;
      const user = getUser.get(username);
      const now = clock();
      const locked = user && user.locked_until > now;
      const secret = fromB64u(authKey);
      // Always run the expensive check so response time does not reveal whether the user exists.
      const ok = checkVerifier(secret, user ? user.verifier : DUMMY_VERIFIER) && !!user && user.active === 1 && !locked;
      if (!ok) {
        if (user && !locked) {
          if (onLoginFailure) { try { onLoginFailure(user.username); } catch (e) { /* never block sign-in on telemetry */ } }
          const failed = user.failed + 1;
          const lock = failed >= cfg.lockoutThreshold ? now + cfg.lockoutMinutes * 60e3 : 0;
          db.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE username = ?').run(lock ? 0 : failed, lock, username);
          appendAudit(db, username, lock ? 'lockout' : 'login_failed', lock ? `locked ${cfg.lockoutMinutes} min` : `attempt ${failed}`);
        }
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      db.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE username = ?').run(username);
      const csrf = issueSession(req, res, user.username, user.role, 'password');
      appendAudit(db, user.username, 'login_ok', 'password');
      return res.json({ username: user.username, role: user.role, csrfToken: csrf, method: 'password' });
    });

    router.post('/api/auth/logout', (req, res) => {
      if (req.session) {
        if (!timingSafeStringEqual(req.headers['x-csrf-token'], req.session.csrf)) {
          return res.status(403).json({ error: 'Security token missing or expired.' });
        }
        deleteSession.run(req.session.id);
        appendAudit(db, req.session.username, 'logout', '');
      }
      setCookie(res, '', 0);
      return res.json({ ok: true });
    });

    // Creates or updates a verifier. Bootstrap (first owner) is only accepted from loopback.
    router.post('/api/auth/enroll', limiters.auth, (req, res) => {
      const parsed = enrollSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid enrollment request.' });
      const { username, role, authKey } = parsed.data;
      const existing = getUser.get(username);
      const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
      const loopback = LOOPBACK.has(req.socket.remoteAddress);
      const session = req.session;
      const sessionOk = session && (UNSAFE.has(req.method) ? timingSafeStringEqual(req.headers['x-csrf-token'], session.csrf) : true);

      let allowed = false;
      let finalRole = role;
      if (!existing) {
        if (sessionOk && session.role === 'owner') allowed = true;
        else if (userCount === 0 && loopback) { allowed = role === 'owner'; }
        else if (pendingEnroll.has(username) && pendingEnroll.get(username) > clock() && role === 'employee') {
          allowed = true;
          pendingEnroll.delete(username);
        }
      } else if (sessionOk && (session.username === username || session.role === 'owner')) {
        allowed = true;
        finalRole = existing.role; // roles cannot be changed through enrollment
      }
      if (!allowed) {
        appendAudit(db, username, 'enroll_denied', 'no approval');
        return res.status(403).json({ error: 'This account cannot be registered from here. Ask the Owner.' });
      }
      const now = clock();
      const verifier = hashVerifier(fromB64u(authKey));
      if (existing) {
        db.prepare('UPDATE users SET verifier = ?, role = ?, failed = 0, locked_until = 0, updated_at = ? WHERE username = ?')
          .run(verifier, finalRole, now, username);
        deleteUserSessions.run(username); // a changed secret must end old sessions
      } else {
        db.prepare('INSERT INTO users (username, role, verifier, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(username, finalRole, verifier, now, now);
      }
      appendAudit(db, username, 'enroll', `${existing ? 'updated' : 'created'} ${finalRole}`);
      return res.json({ ok: true, username, role: finalRole });
    });

    // Owner approves one staff device to enroll (24h, single use). Used when staff accounts pre-date the server.
    router.post('/api/auth/allow-enroll', limiters.api, requireSession(['owner']), (req, res) => {
      const parsed = z.object({ username: usernameSchema }).strict().safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid username.' });
      pendingEnroll.set(parsed.data.username, clock() + 24 * 3600e3);
      appendAudit(db, req.session.username, 'allow_enroll', parsed.data.username);
      return res.json({ ok: true });
    });
  }

  return { attachSession, requireSession, issueSession, setCookie, routes, loadSession, getUser, timingSafeStringEqual };
}

module.exports = { createAuth, COOKIE, UNSAFE, usernameSchema };
