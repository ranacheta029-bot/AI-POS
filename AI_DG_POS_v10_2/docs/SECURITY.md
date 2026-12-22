# Security notes — AI DG POS v10

## Threat model

The app runs in one shop. The server runs on the owner's computer (desktop app) or a shop PC, and POS screens connect to it. The threats considered:

- Someone with a stolen or unlocked device trying to read or change the shop's data.
- A person trying to guess a password or replay a sign-in.
- A staff member trying to see or change owner-only data, or to make themselves an owner.
- A web page or another site trying to make the browser change data (CSRF, cross-site requests).
- Tampering with stored data, incident files or backups, and attempts to hide a change.
- Malicious or oversized input, and unsafe content in product or AI results.

## Controls in place

**Passwords and keys**
- The password is never sent to the server. The browser derives two independent keys from it with PBKDF2-SHA256 (600,000 iterations): one wraps the vault key on the device, and one is the server sign-in key. The server stores only an scrypt verifier of the sign-in key.
- The vault key, the sign-in key and the biometric secrets stay on the device.
- Server data is encrypted per record with AES-256-GCM. Subkeys for events, backups and tokens are derived with HKDF from one master key, so a leaked purpose key does not open other data.
- The master key is protected by the operating system (Electron safeStorage: DPAPI, Keychain or libsecret). Without a secret store it falls back to `data/master.key` with mode 0600. An existing key that cannot be opened stops the app rather than creating a new key.

**Sessions and sign-in**
- Session tokens are 256-bit random values. The server stores only their SHA-256 digest.
- Cookies are HttpOnly, SameSite=Strict, and Secure on HTTPS. A new session replaces the old one at each sign-in, and logout ends it on the server.
- Idle timeout 30 minutes and absolute timeout 12 hours (configurable). Changing a password ends that user's sessions.
- Five wrong passwords lock the account for 15 minutes. Responses never reveal whether a user exists, and failed attempts are recorded as events for AI Guardian.
- Sign-in attempts are limited to 20 per minute per address (Retry-After is sent).

**Biometric sign-in**
- WebAuthn platform authenticator with user verification required, origin and RP ID checks, single-use challenges that expire after two minutes, and a signature counter that refuses a cloned key.
- The vault key is wrapped by keys derived from the PRF output on the device. The server never receives the PRF output or the vault key.

**Authorisation**
- Owner and staff roles are enforced on every server route. Refused attempts are written to the audit log.
- Staff enrolment needs an owner session, or a single-use owner approval that lasts 24 hours. The first owner can be created only from the computer running the server. Roles cannot be changed through enrolment.

**Requests**
- State-changing requests need the CSRF token of the session and an allowed Origin. Bodies must be JSON, are limited to 1 MB, and events are limited to 8 KB each and 200 per batch.
- All input is validated with strict schemas (unknown fields are refused). Identifiers used in file paths are checked against fixed patterns before any file access.
- Parameterised SQL only. Error responses never include stack traces or file paths.

**Headers and browser**
- Content-Security-Policy: `default-src 'self'`, connections to the same origin only, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` allowing the camera to this site only, `Cache-Control: no-store` for API responses, and HSTS on HTTPS.
- Desktop shell: context isolation, sandboxed renderer, no Node in the page, navigation restricted to the local server, external links only for http(s) through the system browser, and camera or notification permission only for this origin (microphone refused).

**Audit and integrity**
- The audit log is a hash chain (each entry covers the previous one). `GET /api/audit/verify` recomputes it. Edits and deletions are detected.
- Incident files are sealed with AES-256-GCM. Backups are sealed, digested with SHA-256, and drilled.

**Email and external services**
- Gmail uses OAuth 2.0 with PKCE (S256), the `gmail.send` scope only, and a single-use state value. The refresh token is encrypted at rest. The app never stores a Gmail password.
- Product lookups send only the barcode to the public Open Food Facts catalogue. Optional AI enrichment runs on the server; its output is length-limited, sanitised and shown as unverified.

## Test evidence

Security suite (15 tests), unit tests for cryptography and the audit chain, and integration tests for sessions, WebAuthn and Gmail. See `docs/TEST_REPORT.md`.

## Known gaps (do not skip before going live)

1. **Inline handlers.** The existing POS markup uses inline `onclick` handlers, so the page keeps `script-src 'unsafe-inline'`. Moving to a nonce or hash policy means rewriting those handlers. This is the largest remaining hardening item.
2. **Local network.** The server listens on 127.0.0.1 by default. Other devices on the Wi-Fi need HTTPS (WebAuthn requires a secure context). TLS termination is not included in this build.
3. **Rate limits and sessions live in memory.** They reset on restart and assume a single server process.
4. **Master key custody.** Data cannot be recovered without the master key. Store a copy in a safe place, separate from the computer.
5. **No third-party penetration test.** The tests above are automated checks, not an audit.
6. **Trusted computer.** An attacker with administrator access to the server computer can read process memory and the OS keystore entries of the logged-in user.

## Before going live

- Set `AMH_MASTER_KEY` or rely on the OS store, and back up the key.
- Use HTTPS for any device other than the server computer.
- Set a strong Owner password and keep the recovery key on paper, away from the computer.
- Check that `GET /api/audit/verify` reports `ok: true` after the first week, and review open AI Guardian incidents.
- Run `npm test` and `npm run test:desktop` on the machine that will run the shop.
