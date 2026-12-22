'use strict';
const { z } = require('zod');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { sha256 } = require('./crypto');
const { appendAudit } = require('./audit');
const { usernameSchema } = require('./auth');

const CHALLENGE_TTL_MS = 2 * 60e3;

const credentialSchema = z.object({ id: z.string().min(16).max(512) }).passthrough();

function createWebAuthn({ db, cfg, auth, clock = Date.now }) {
  const credsFor = db.prepare('SELECT * FROM webauthn_credentials WHERE username = ? ORDER BY created_at');
  const credById = db.prepare('SELECT * FROM webauthn_credentials WHERE id = ?');
  const insertCred = db.prepare('INSERT INTO webauthn_credentials (id, username, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const deleteCred = db.prepare('DELETE FROM webauthn_credentials WHERE id = ? AND username = ?');
  const bumpCounter = db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used = ? WHERE id = ?');
  const saveChallenge = db.prepare(`INSERT INTO webauthn_challenges (key, challenge, expires_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET challenge = excluded.challenge, expires_at = excluded.expires_at`);
  const getChallenge = db.prepare('SELECT * FROM webauthn_challenges WHERE key = ?');
  const dropChallenge = db.prepare('DELETE FROM webauthn_challenges WHERE key = ?');
  const sweepChallenges = db.prepare('DELETE FROM webauthn_challenges WHERE expires_at < ?');

  const transportsOf = c => (c.transports ? JSON.parse(c.transports) : undefined);

  function takeChallenge(key) {
    const row = getChallenge.get(key);
    dropChallenge.run(key); // single use, even when verification later fails
    if (!row || row.expires_at < clock()) return null;
    return row.challenge;
  }

  function routes(router, limiters, requireSession) {
    router.get('/api/webauthn/credentials', requireSession(), (req, res) => {
      const list = credsFor.all(req.session.username).map(c => ({ id: c.id, createdAt: c.created_at, lastUsed: c.last_used }));
      res.json({ credentials: list });
    });

    router.post('/api/webauthn/register/options', requireSession(), async (req, res) => {
      const { username } = req.session;
      const options = await generateRegistrationOptions({
        rpName: cfg.rpName,
        rpID: cfg.rpID,
        userName: username,
        userDisplayName: username,
        userID: new Uint8Array(sha256(Buffer.from(`user:${username}`))),
        attestationType: 'none',
        excludeCredentials: credsFor.all(username).map(c => ({ id: c.id, transports: transportsOf(c) })),
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        supportedAlgorithmIDs: [-7, -257],
      });
      saveChallenge.run(`reg:${req.session.id}`, options.challenge, clock() + CHALLENGE_TTL_MS);
      res.json(options);
    });

    router.post('/api/webauthn/register/verify', requireSession(), async (req, res) => {
      const parsed = credentialSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Biometric registration failed. Try again.' });
      const challenge = takeChallenge(`reg:${req.session.id}`);
      if (!challenge) return res.status(400).json({ error: 'Start the biometric setup again.' });
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: req.body,
          expectedChallenge: challenge,
          expectedOrigin: cfg.allowedOrigins,
          expectedRPID: cfg.rpID,
          requireUserVerification: true,
        });
      } catch (e) {
        verification = { verified: false };
      }
      if (!verification.verified) {
        appendAudit(db, req.session.username, 'webauthn_register_failed', '');
        return res.status(400).json({ error: 'Biometric setup was not accepted. Use the fingerprint or face on this device.' });
      }
      const c = verification.registrationInfo.credential;
      if (credById.get(c.id)) return res.status(409).json({ error: 'This biometric is already registered.' });
      insertCred.run(c.id, req.session.username, Buffer.from(c.publicKey), c.counter, JSON.stringify(c.transports || []), clock());
      appendAudit(db, req.session.username, 'webauthn_registered', 'device biometric');
      return res.json({ ok: true, credentialId: c.id });
    });

    router.delete('/api/webauthn/credentials/:id', requireSession(), (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[A-Za-z0-9_-]{16,512}$/.test(id)) return res.status(400).json({ error: 'Invalid credential id.' });
      const r = deleteCred.run(id, req.session.username);
      if (!r.changes) return res.status(404).json({ error: 'Credential not found.' });
      appendAudit(db, req.session.username, 'webauthn_removed', 'device biometric');
      return res.json({ ok: true });
    });

    router.post('/api/webauthn/login/options', limiters.auth, async (req, res) => {
      const parsed = z.object({ username: usernameSchema }).strict().safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Enter your username first.' });
      const { username } = parsed.data;
      const creds = credsFor.all(username);
      const options = await generateAuthenticationOptions({
        rpID: cfg.rpID,
        allowCredentials: creds.map(c => ({ id: c.id, transports: transportsOf(c) })),
        userVerification: 'required',
      });
      sweepChallenges.run(clock());
      saveChallenge.run(`auth:${username}`, options.challenge, clock() + CHALLENGE_TTL_MS);
      return res.json(options);
    });

    router.post('/api/webauthn/login/verify', limiters.auth, async (req, res) => {
      const parsed = z.object({ username: usernameSchema, response: credentialSchema }).strict().safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Biometric sign-in failed.' });
      const { username, response } = parsed.data;
      const failed = () => res.status(401).json({ error: 'Biometric sign-in failed. Use your password.' });
      const challenge = takeChallenge(`auth:${username}`);
      const cred = credById.get(response.id);
      if (!challenge || !cred || cred.username !== username) {
        appendAudit(db, username, 'webauthn_failed', 'unknown challenge or credential');
        return failed();
      }
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: cfg.allowedOrigins,
          expectedRPID: cfg.rpID,
          credential: { id: cred.id, publicKey: cred.public_key, counter: cred.counter, transports: transportsOf(cred) },
          requireUserVerification: true,
        });
      } catch (e) {
        verification = { verified: false };
      }
      if (!verification.verified) {
        appendAudit(db, username, 'webauthn_failed', 'signature rejected');
        return failed();
      }
      const newCounter = verification.authenticationInfo.newCounter;
      // A counter that does not increase suggests the authenticator key was cloned.
      if ((cred.counter > 0 || newCounter > 0) && newCounter <= cred.counter) {
        appendAudit(db, username, 'webauthn_cloned', 'counter did not advance');
        return failed();
      }
      const user = auth.getUser.get(username);
      const now = clock();
      if (!user || user.active !== 1 || user.locked_until > now) {
        appendAudit(db, username, 'webauthn_failed', 'account unavailable');
        return failed();
      }
      bumpCounter.run(newCounter, now, cred.id);
      db.prepare('UPDATE users SET failed = 0 WHERE username = ?').run(username);
      const csrf = auth.issueSession(req, res, user.username, user.role, 'webauthn');
      appendAudit(db, user.username, 'login_ok', 'biometric');
      return res.json({ username: user.username, role: user.role, csrfToken: csrf, method: 'webauthn' });
    });
  }

  return { routes };
}

module.exports = { createWebAuthn };
